import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { BranchRef, Branches, Counts, PrRef, SessionRef } from '../types'
import { branchEntries, prEntries, stateEntries } from './pill-model'
import type { PillItem } from './pill-model'

const COUNTS = { plugin: 'session-dots', key: 'counts' } as const
const counts = atom(COUNTS, null)
const branches = atom({ plugin: 'session-dots', key: 'branches' } as const, null)
/** How many times the pill's drawing has failed: each time it is drawn anew under another key. */
const failures = atom({ plugin: 'session-dots', key: 'failures' } as const, 0)

const SERVER = 'ccd_session_mgmt'
const POLL_MS = 5000
/**
 * Git is local and cheap, GitHub is not: its hourly quota is the account's, so branches
 * and PRs are scanned once a minute for all the open sessions together, not once each.
 */
const SCAN_PERIOD_MS = 60_000
/** In the store the sessions share: when the last scan started, whoever made it. */
const SCAN_STARTED = 'scan-started'
/** In the store the sessions share: what the last finished scan found. */
const SCAN_RESULT = 'scan-result'
const YELLOW = '#e5b400'
const BLUE = '#3b82f6'
const GREY = '#9ca3af'
const PURPLE = '#a371f7'
const GREEN = '#3fb950'
/** The wait before a failed pill is drawn anew: this long the first time, doubled each time after. */
const RETRY_MS = 5_000
const RETRY_MAX_MS = 300_000
/** Cells from the cell's start back to the right edge of the message box's last icon, on the desktop. */
const RIGHT_INSET = 3.5

/**
 * The folder whose child repositories are scanned, from the `codeRoot` setting: a leading
 * `~` is the home folder, slashes are forward, none is left at the end.
 */
export function codeRoot(setting: string, home: string): string {
  const path = /^~(?=$|[\\/])/.test(setting) ? home + setting.slice(1) : setting
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

async function rootFolder($: EngineInterface, options: PluginOptions): Promise<string> {
  return codeRoot(String(options.codeRoot), (await $.env.get('USERPROFILE')) ?? '~')
}

type Row = {
  sessionId?: string
  title?: string
  cwd?: string
  branch?: string
  prNumber?: number
  link?: string
  state?: string
  isArchived?: boolean
}

/** Counts the sidebar dots in the JSON array list_sessions answers, and keeps the rows. */
export function tally(text: string): Counts {
  const parsed: unknown = JSON.parse(text)
  if (!Array.isArray(parsed)) {
    return { needsInput: 0, unread: 0, error: 'unexpected answer' }
  }
  let needsInput = 0
  let unread = 0
  let working = 0
  const rows: SessionRef[] = []
  for (const row of parsed as Row[]) {
    if (row.isArchived) continue
    if (row.state === 'needs_input') needsInput += 1
    else if (row.state === 'unread') unread += 1
    else if (row.state === 'working') working += 1
    if (row.sessionId) {
      rows.push({
        id: row.sessionId,
        title: row.title ?? '',
        cwd: row.cwd ?? '',
        branch: row.branch ?? '',
        prNumber: row.prNumber ?? 0,
        state: row.state ?? '',
        link: row.link ?? '',
      })
    }
  }
  return { needsInput, unread, working, rows, error: null }
}

/**
 * The branches whose code is not on the default branch, from
 * `git for-each-ref --format='%(refname:short) %(ahead-behind:<base>)'`: those with
 * commits of their own, less the default branch and the branches of merged PRs
 * (a squash merge leaves a branch's own commits off the default branch for good).
 */
export function unmergedBranches(
  refLines: string,
  mergedHeads: readonly string[],
  defaultBranch: string,
): string[] {
  const out: string[] = []
  for (const line of refLines.split('\n')) {
    const [name, ahead] = line.trim().split(/\s+/)
    if (!name || name === defaultBranch) continue
    if (!(Number(ahead) > 0)) continue
    if (mergedHeads.includes(name)) continue
    out.push(name)
  }
  return out
}

/**
 * Whether a branch is mine: at least one of its own commits (`git log --format=%ae
 * <base>..<branch>`) carries my address. A collaborator's branch checked out locally
 * has none. With no address of mine configured nothing is hidden.
 */
export function isOwnBranch(authorEmails: string, me: string): boolean {
  const mine = me.trim().toLowerCase()
  if (mine === '') return true
  return authorEmails.split('\n').some(line => line.trim().toLowerCase() === mine)
}

type GhPr = { number: number; headRefName: string; title: string; author?: { login?: string } }

const failed = (error: string): Branches => ({ count: 0, names: [], error })

/** What one repository's scan came to; `null` when one of its commands failed. */
export type RepoScan = { items: BranchRef[]; openPrs: PrRef[] } | null

/**
 * Every repository's scan folded into one value. A repository whose git or gh failed
 * is left out and named in `failedRepos`, so one unreachable remote no longer costs
 * the count of all the others; the error is kept for the case where not one
 * repository could be scanned, where a count of zero would be a lie.
 */
export function combineRepos(scans: readonly { repo: string; scan: RepoScan }[]): Branches {
  const items: BranchRef[] = []
  const openPrs: PrRef[] = []
  const failedRepos: string[] = []
  for (const { repo, scan } of scans) {
    if (scan === null) {
      failedRepos.push(repo)
      continue
    }
    items.push(...scan.items)
    openPrs.push(...scan.openPrs)
  }
  if (scans.length > 0 && failedRepos.length === scans.length) {
    return failed(`git or gh failed in ${failedRepos.join(', ')}`)
  }
  const names = items.map(b => `${b.repo}/${b.name}`)
  return { count: items.length, names, items, openPrs, failedRepos, error: null }
}

/**
 * One repository's branches with work and no PR, and the open PRs of `login`, the account
 * gh is signed in to; `null` on failure.
 */
async function scanRepo($: EngineInterface, repo: string, cwd: string, login: string): Promise<RepoScan> {
  const items: BranchRef[] = []
  const openPrs: PrRef[] = []

  // A repository with no origin default has nothing to compare against: nothing to
  // report, and no failure either.
  const head = await $.process.run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd })
  const base = head.stdout.trim()
  if (head.exitCode !== 0 || base === '') return { items, openPrs }
  const defaultBranch = base.replace(/^origin\//, '')

  const refs = await $.process.run(
    ['git', 'for-each-ref', `--format=%(refname:short) %(ahead-behind:${base})`, 'refs/heads'],
    { cwd },
  )
  if (refs.exitCode !== 0) return null

  const open = await $.process.run(
    ['gh', 'pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,headRefName,title,author'],
    { cwd },
  )
  if (open.exitCode !== 0) return null
  const openHeads = new Set<string>()
  for (const pr of JSON.parse(open.stdout) as GhPr[]) {
    // A branch with an open PR, whoever opened it, is not the purple counter's business.
    openHeads.add(pr.headRefName)
    // The green counter is for my PRs: not a collaborator's, a bot's, or one with no author.
    if (pr.author?.login !== login) continue
    openPrs.push({ repo, number: pr.number, head: pr.headRefName, title: pr.title })
  }

  // GitHub is asked for merged PRs only where a branch has commits of its own and no open PR.
  const withoutPr = (names: string[]) => names.filter(name => !openHeads.has(name))
  if (withoutPr(unmergedBranches(refs.stdout, [], defaultBranch)).length === 0) return { items, openPrs }
  const merged = await $.process.run(
    ['gh', 'pr', 'list', '--state', 'merged', '--limit', '200', '--json', 'headRefName'],
    { cwd },
  )
  if (merged.exitCode !== 0) return null
  const mergedHeads = (JSON.parse(merged.stdout) as { headRefName: string }[]).map(p => p.headRefName)
  // The repository's own address, as git would sign a commit there.
  const me = (await $.process.run(['git', 'config', 'user.email'], { cwd })).stdout
  for (const name of withoutPr(unmergedBranches(refs.stdout, mergedHeads, defaultBranch))) {
    const log = await $.process.run(['git', 'log', '--format=%ae', `${base}..${name}`], { cwd })
    if (log.exitCode !== 0) return null
    if (!isOwnBranch(log.stdout, me)) continue
    items.push({ repo, name })
  }
  return { items, openPrs }
}

/** Scans every git repository directly under `root`, one broken one apart. */
async function scanBranches($: EngineInterface, root: string): Promise<Branches> {
  const scans: { repo: string; scan: RepoScan }[] = []
  const entries = await $.fs.list(root)
  // The account gh is signed in to is the same in every repository: asked once a scan.
  // Without it nobody's PRs can be told from mine, and a count would be a guess.
  const who = await $.process.run(['gh', 'api', 'user', '--jq', '.login'])
  if (who.exitCode !== 0) return failed('gh could not name its account')
  const login = who.stdout.trim()
  for (const entry of entries) {
    if (entry.kind !== 'dir') continue
    const repo = entry.name
    const cwd = `${root}/${repo}`
    if (!(await $.fs.exists(`${cwd}/.git`))) continue
    // A repository that throws is as failed as one whose command came back non-zero.
    let scan: RepoScan = null
    try {
      scan = await scanRepo($, repo, cwd, login)
    } catch {
      scan = null
    }
    scans.push({ repo, scan })
  }
  return combineRepos(scans)
}

/**
 * Whether this session is to make the scan now: a period has passed since the last one
 * started, and no other session claimed this one first. A session closed in the middle
 * of its scan holds nothing up: the next period is claimed like any other.
 */
async function claimScan($: EngineInterface): Promise<boolean> {
  const started = await $.store.get(SCAN_STARTED, { isVersioned: true })
  const now = await $.clock.now()
  if (now - Number(started.value ?? 0) < SCAN_PERIOD_MS) return false
  return (await $.store.set(SCAN_STARTED, now, { ifVersion: started.version })).isSet
}

/** What the last scan found, made by this session when one is due; null before the first. */
async function sharedScan($: EngineInterface, root: string): Promise<Branches | null> {
  if (await claimScan($)) {
    await $.store.set(SCAN_RESULT, await scanBranches($, root).catch(err => failed(String(err))))
  }
  return ((await $.store.get(SCAN_RESULT)) ?? null) as Branches | null
}

/**
 * Whether a poll found what is already held, and so has nothing to write: every write draws
 * the pill again, and the app fails a pill that leaves one draw unanswered for 2 s, as on a
 * busy machine.
 */
const isHeld = (held: Counts | Branches | null, found: Counts | Branches | null) =>
  JSON.stringify(held) === JSON.stringify(found)

/** How long to wait before drawing the pill anew, after `earlier` failures before this one. */
export function retryDelay(earlier: number): number {
  return Math.min(RETRY_MS * 2 ** earlier, RETRY_MAX_MS)
}

/** The pill's counters, left to right; a counter at zero is left out. */
export function pillItems(sessions: Counts | null, work: Branches | null, root: string): PillItem[] {
  const items: PillItem[] = []
  const plain = (key: string, color: string, text: string, isDim = false): PillItem => ({
    key,
    color,
    text,
    isDim,
    title: '',
    entries: [],
  })
  // A source that failed shows its question mark, so a blank pill means zero.
  if (sessions?.error) {
    items.push(plain('sessions', GREY, '● ?', true))
  } else if (sessions) {
    const rows = sessions.rows ?? []
    const dots = [
      { key: 'needs-input', state: 'needs_input', title: 'En attente de réponse', color: YELLOW, count: sessions.needsInput },
      { key: 'unread', state: 'unread', title: 'Terminées, pas encore lues', color: BLUE, count: sessions.unread },
      { key: 'working', state: 'working', title: 'En cours', color: GREY, count: sessions.working ?? 0 },
    ]
    for (const d of dots) {
      if (d.count === 0) continue
      items.push({
        ...plain(d.key, d.color, `● ${d.count}`),
        title: d.title,
        entries: stateEntries(rows, d.state, root),
      })
    }
  }
  if (work?.error) {
    items.push(plain('branches', PURPLE, '⎇ ?', true))
    return items
  }
  if (!work) return items
  const rows = sessions?.rows ?? []
  const open = work.openPrs ?? []
  const failedRepos = work.failedRepos ?? []
  // A repository that could not be scanned draws the counter even at zero, so its line
  // in the list is reachable rather than silently dropped.
  if (work.count > 0 || failedRepos.length > 0) {
    items.push({
      ...plain('branches', PURPLE, `⎇ ${work.count}`),
      title: 'Branches sans PR, pas sur main',
      entries: branchEntries(work.items ?? [], rows, root, failedRepos),
    })
  }
  if (open.length > 0) {
    items.push({
      ...plain('open-prs', GREEN, `↑ ${open.length}`),
      title: 'PR ouvertes, pas encore mergées',
      entries: prEntries(open, rows, root),
    })
  }
  return items
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    const poll = async () => {
      let value: Counts
      try {
        const result = await $.mcp.call(SERVER, 'list_sessions', { limit: 200 })
        const block = result.content.find(c => c.type === 'text')
        const text = block && block.type === 'text' ? block.text : undefined
        if (result.isError || text === undefined) {
          value = { needsInput: 0, unread: 0, error: 'list_sessions failed' }
        } else {
          value = tally(text)
        }
      } catch (err) {
        value = { needsInput: 0, unread: 0, error: String(err) }
      }
      if (!isHeld(await read($, counts), value)) await update($, counts, () => value)
    }

    const pollBranches = async () => {
      let value: Branches | null
      try {
        value = await sharedScan($, await rootFolder($, options))
      } catch (err) {
        value = failed(String(err))
      }
      if (!isHeld(await read($, branches), value)) await update($, branches, () => value)
    }

    await poll()
    $.clock.every(POLL_MS, () => void poll())
    // The scan may wait on the network: it never holds up the session's start.
    void pollBranches()
    $.clock.every(POLL_MS, () => void pollBranches())

    return next(e)
  })

  // A pill the app gave up on stays dead under its key until the mod is loaded again, even when
  // the machine was only busy for a moment: another key draws a new one. Two windows failing
  // together write the same count.
  on('ui.fault', async ($, e, next) => {
    const earlier = await read($, failures)
    $.clock.after(retryDelay(earlier), () => void update($, failures, () => earlier + 1))
    return next(e)
  })

  // A press in the pill names a session: open it through the app's own link for it.
  // The post comes from code, so only a session the app listed, with its link, is opened.
  on('ui.message', async ($, e, next) => {
    const data = e.data as { open?: unknown } | null
    const id = typeof data?.open === 'string' ? data.open : ''
    const rows = (await $.state.get(COUNTS)).value?.rows ?? []
    const row = rows.find(r => r.id === id)
    if (row && row.link.startsWith('claude://')) {
      await $.process.run(['explorer.exe', row.link])
    }
    return next(e)
  })

  // A cell of width 0 takes no room beside the prompt; the pill floats from it,
  // anchored just above the message box. The cell starts a little past the box's
  // right edge on the desktop, so RIGHT_INSET pulls the text back in line with it.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    const items = pillItems(await read($, counts), await read($, branches), await rootFolder($, options))
    if (items.length === 0) {
      return next(e)
    }

    // BesidePrompt is raised on the terminal and the desktop, whose tables both hold Client.
    const elements = $.ui.resolve(e)
    if (!('Client' in elements)) {
      return next(e)
    }
    const { Box, Client } = elements
    const failed = await read($, failures)

    return (
      <Box width={0}>
        <Box position="absolute" anchor="above" right={RIGHT_INSET} bottom={0}>
          <Client key={failed === 0 ? 'pill' : `pill-${failed}`} module="./pill.tsx" props={{ items }} />
        </Box>
      </Box>
    )
  })
}
