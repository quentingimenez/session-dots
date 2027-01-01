import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BranchRef, Branches, Counts, PrRef, RepoRef, SessionRef } from '../types'
import { branchEntries, failedEntries, painted, prEntries, stateEntries } from './pill-model'
import type { PillItem, Places } from './pill-model'
import { scanSignature, settingsFrom } from './settings'
import type { Counter, PrScope, Settings } from './settings'
import { TEXTS } from './texts'

const COUNTS = { plugin: 'session-dots', key: 'counts' } as const
const counts = atom(COUNTS, null)
const branches = atom({ plugin: 'session-dots', key: 'branches' } as const, null)
/** How many times the pill's drawing has failed: each time it is drawn anew under another key. */
const failures = atom({ plugin: 'session-dots', key: 'failures' } as const, 0)

const SERVER = 'ccd_session_mgmt'
/** The app's server that knows its windows, and which session each pane of them shows. */
const WINDOWS = 'ccd_window'
/** In the store the sessions share: when the last scan started, whoever made it. */
const SCAN_STARTED = 'scan-started'
/** In the store the sessions share: what the last finished scan found. */
const SCAN_RESULT = 'scan-result'
/** In the store the sessions share: the settings the last scan was claimed with (`scanSignature`). */
const SCAN_SETTINGS = 'scan-settings'
/**
 * In the store the sessions share: `question:<session id>`, for each session that ended its
 * turn on a question nobody has answered yet, with what a list needs to name it (`Asker`).
 */
const QUESTION = 'question:'
/**
 * In the store the sessions share: `finished:<session id>`, for each session whose turn ended
 * in a pane the person was not in, until they go to it. The app takes a session it shows in
 * any pane as read, and never gives it the blue dot.
 */
const FINISHED = 'finished:'
/** The app's tool that ends a turn: its `ask` is the question the box under the answer shows. */
const WRAP_UP = 'mcp__ccd_turn__wrap_up'
/** Who sends a prompt that is not the person's, and so answers no question. */
const NOT_THE_PERSON: readonly string[] = [
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'projects-relay',
  'coordinator',
  'observer',
  'observer-activity',
  'plugin',
]
/** The wait before a failed pill is drawn anew: this long the first time, doubled each time after. */
const RETRY_MS = 5_000
const RETRY_MAX_MS = 300_000
/** Cells from the cell's start back to the right edge of the message box's last icon, on the desktop. */
const RIGHT_INSET = 3.5

/**
 * One code folder as the `codeRoot` setting names it: a leading `~` is the home folder,
 * slashes are forward, none is left at the end.
 */
export function codeRoot(setting: string, home: string): string {
  const path = /^~(?=$|[\\/])/.test(setting) ? home + setting.slice(1) : setting
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** The code folders, from the `codeRoot` setting: what it names between `;`, none twice. */
export function codeRoots(setting: string, home: string): string[] {
  const roots: string[] = []
  for (const entry of setting.split(';')) {
    if (entry.trim() === '') continue
    const root = codeRoot(entry.trim(), home)
    if (!roots.includes(root)) roots.push(root)
  }
  return roots
}

/** The code folders of this machine: home is `USERPROFILE` on Windows, `HOME` elsewhere. */
async function codeFolders($: EngineInterface, s: Settings): Promise<string[]> {
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || '~'
  return codeRoots(s.codeRoot, home)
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

/** What the store keeps of a session that asked. */
type Asker = { title: string; cwd: string; link: string }

/** The state a session counts under, from the one the app gives it. */
function stateOf(id: string, state: string, asking: ReadonlySet<string>, finished: ReadonlySet<string>): string {
  if (asking.has(id)) return 'needs_input'
  return state === 'idle' && finished.has(id) ? 'unread' : state
}

/**
 * Counts the sidebar dots in the JSON array list_sessions answers, and keeps the rows. A
 * session in `asking` counts as waiting whatever its dot: the app draws a question that
 * ends a turn like any finished turn, blue and then nothing once it was read. One in
 * `finished` counts as unread where the app shows no dot. `own` is this session when it asked
 * or finished: the app leaves it out of its answer.
 */
export function tally(
  text: string,
  asking: ReadonlySet<string>,
  finished: ReadonlySet<string>,
  own: SessionRef | null,
): Counts {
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
    const state = stateOf(row.sessionId ?? '', row.state ?? '', asking, finished)
    if (state === 'needs_input') needsInput += 1
    else if (state === 'unread') unread += 1
    else if (state === 'working') working += 1
    if (row.sessionId) {
      rows.push({
        id: row.sessionId,
        title: row.title ?? '',
        cwd: row.cwd ?? '',
        branch: row.branch ?? '',
        prNumber: row.prNumber ?? 0,
        state,
        link: row.link ?? '',
      })
    }
  }
  if (own && !rows.some(row => row.id === own.id)) {
    if (own.state === 'needs_input') needsInput += 1
    else unread += 1
    rows.push(own)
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
 * <base>..<branch>`) carries one of my addresses, the repository's `user.email` and
 * those of the `myEmails` setting. A collaborator's branch checked out locally has
 * none. With no address of mine known nothing is hidden.
 */
export function isOwnBranch(authorEmails: string, mine: readonly string[]): boolean {
  const known = mine.map(address => address.trim().toLowerCase()).filter(address => address !== '')
  if (known.length === 0) return true
  return authorEmails.split('\n').some(line => known.includes(line.trim().toLowerCase()))
}

type GhPr = { number: number; headRefName: string; title: string; author?: { login?: string; is_bot?: boolean } }

/**
 * Whether an open pull request is the green counter's, as the `prScope` setting has it;
 * `login` is the account gh is signed in to.
 */
export function isCountedPr(author: GhPr['author'], scope: PrScope, login: string): boolean {
  if (scope === 'all') return true
  // One gh names no author for is not known to be a bot's.
  if (scope === 'not-bots') return author?.is_bot !== true
  // Mine: not a collaborator's, a bot's, or one with no author.
  return author?.login === login
}

/**
 * Whether the `ignoreRepos` setting leaves out a repository, or a folder on the way to
 * one: it is named there, or lies under a folder named there.
 */
export function isIgnored(name: string, ignored: readonly string[]): boolean {
  const lower = name.toLowerCase()
  return ignored.some(entry => lower === entry || lower.startsWith(`${entry}/`))
}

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

/** The gh calls one scan has made: GitHub's hourly quota is spent on these. */
type GhCount = { calls: number }

/** Runs gh, in a repository's folder when one is given, and counts the call. */
function gh($: EngineInterface, count: GhCount, args: readonly string[], cwd?: string) {
  count.calls += 1
  return $.process.run(['gh', ...args], cwd === undefined ? undefined : { cwd })
}

/** Folders that hold no repository of mine worth the search: hidden ones and dependencies. */
const isUnsearched = (name: string) => name.startsWith('.') || name === 'node_modules'

/**
 * The repositories under the code folders, down to the depth the `scanDepth` setting
 * allows and less those `ignoreRepos` leaves out, each named by its path under its code
 * folder; and the code folders that could not be read. A repository is searched no
 * further, and neither is a hidden folder or `node_modules`.
 */
async function findRepos(
  $: EngineInterface,
  roots: readonly string[],
  s: Settings,
): Promise<{ repos: RepoRef[]; unread: string[] }> {
  const repos: RepoRef[] = []
  const unread: string[] = []
  // A code folder inside another names the same repositories: each counts once.
  const add = (repo: RepoRef) => {
    if (!repos.some(known => known.path === repo.path)) repos.push(repo)
  }
  const search = async (folder: string, prefix: string, level: number): Promise<void> => {
    for (const entry of await $.fs.list(folder)) {
      if (entry.kind !== 'dir') continue
      const name = `${prefix}${entry.name}`
      if (isIgnored(name, s.ignoreRepos)) continue
      const path = `${folder}/${entry.name}`
      if (await $.fs.exists(`${path}/.git`)) {
        add({ name, path })
      } else if (level < s.scanDepth && !isUnsearched(entry.name)) {
        // A folder below a code folder that cannot be read holds nothing to count.
        await search(path, `${name}/`, level + 1).catch(() => undefined)
      }
    }
  }
  for (const root of roots) {
    // A code folder that is itself a repository is that one repository.
    if (await $.fs.exists(`${root}/.git`)) {
      const name = root.slice(root.lastIndexOf('/') + 1)
      if (!isIgnored(name, s.ignoreRepos)) add({ name, path: root })
      continue
    }
    try {
      await search(root, '', 1)
    } catch {
      unread.push(root)
    }
  }
  return { repos, unread }
}

/**
 * One repository's branches with work and no PR, and its open PRs that the settings
 * count (`login` is the account gh is signed in to, asked for only when my PRs alone
 * count); `null` on failure. A counter that is turned off costs none of its commands.
 */
async function scanRepo(
  $: EngineInterface,
  repo: RepoRef,
  login: string,
  s: Settings,
  count: GhCount,
): Promise<RepoScan> {
  const cwd = repo.path
  const items: BranchRef[] = []
  const openPrs: PrRef[] = []

  // A repository with no origin default has nothing to compare against: nothing to
  // report, and no failure either.
  const head = await $.process.run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd })
  const base = head.stdout.trim()
  if (head.exitCode !== 0 || base === '') return { items, openPrs }
  const defaultBranch = base.replace(/^origin\//, '')

  // The local branches, each with its distance to the default branch; null when the branch
  // counter is off, and no branch is read.
  let refLines: string | null = null
  if (s.show.branches) {
    const refs = await $.process.run(
      ['git', 'for-each-ref', `--format=%(refname:short) %(ahead-behind:${base})`, 'refs/heads'],
      { cwd },
    )
    if (refs.exitCode !== 0) return null
    refLines = refs.stdout
  }

  const open = await gh($, count, ['pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,headRefName,title,author'], cwd)
  if (open.exitCode !== 0) return null
  const openHeads = new Set<string>()
  for (const pr of JSON.parse(open.stdout) as GhPr[]) {
    // A branch with an open PR, whoever opened it, is not the purple counter's business.
    openHeads.add(pr.headRefName)
    if (!isCountedPr(pr.author, s.prScope, login)) continue
    openPrs.push({ repo: repo.name, path: cwd, number: pr.number, head: pr.headRefName, title: pr.title })
  }
  if (refLines === null) return { items, openPrs }

  // GitHub is asked for merged PRs only where a branch has commits of its own and no open PR.
  const withoutPr = (names: string[]) => names.filter(name => !openHeads.has(name))
  if (withoutPr(unmergedBranches(refLines, [], defaultBranch)).length === 0) return { items, openPrs }
  const merged = await gh($, count, ['pr', 'list', '--state', 'merged', '--limit', '200', '--json', 'headRefName'], cwd)
  if (merged.exitCode !== 0) return null
  const mergedHeads = (JSON.parse(merged.stdout) as { headRefName: string }[]).map(p => p.headRefName)
  const candidates = withoutPr(unmergedBranches(refLines, mergedHeads, defaultBranch))
  if (s.branchScope === 'all') {
    return { items: candidates.map(name => ({ repo: repo.name, path: cwd, name })), openPrs }
  }
  // My addresses: the repository's own, as git would sign a commit there, and those set.
  const mine = [(await $.process.run(['git', 'config', 'user.email'], { cwd })).stdout, ...s.myEmails]
  for (const name of candidates) {
    const log = await $.process.run(['git', 'log', '--format=%ae', `${base}..${name}`], { cwd })
    if (log.exitCode !== 0) return null
    if (!isOwnBranch(log.stdout, mine)) continue
    items.push({ repo: repo.name, path: cwd, name })
  }
  return { items, openPrs }
}

/** Scans every repository under the code folders, one broken one apart. */
async function scanBranches($: EngineInterface, roots: readonly string[], s: Settings): Promise<Branches> {
  const count: GhCount = { calls: 0 }
  const { repos, unread } = await findRepos($, roots, s)
  // With both counters off the repositories are still found, to name the sessions by
  // them, and neither git nor gh is run.
  if (!s.show.branches && !s.show.prs) return { ...combineRepos([]), repos, ghCalls: 0 }
  // A code folder that cannot be read is named like a repository that cannot be scanned.
  const scans: { repo: string; scan: RepoScan }[] = unread.map(root => ({ repo: root, scan: null }))
  let login = ''
  if (s.show.prs && s.prScope === 'mine') {
    // The account gh is signed in to is the same in every repository: asked once a scan.
    // Without it nobody's PRs can be told from mine, and a count would be a guess.
    const who = await gh($, count, ['api', 'user', '--jq', '.login'])
    if (who.exitCode !== 0) return { ...failed('gh could not name its account'), repos, ghCalls: count.calls }
    login = who.stdout.trim()
  }
  for (const repo of repos) {
    // A repository that throws is as failed as one whose command came back non-zero.
    let scan: RepoScan = null
    try {
      scan = await scanRepo($, repo, login, s, count)
    } catch {
      scan = null
    }
    scans.push({ repo: repo.name, scan })
  }
  return { ...combineRepos(scans), repos, ghCalls: count.calls }
}

/**
 * How long after a scan starts the next one is due: the wait the `scanSeconds` setting
 * names, or longer when the last scan made so many gh calls that scanning at that pace
 * would pass the `ghCallsPerHour` setting. GitHub's hourly quota is the account's, shared
 * with everything else the person does with gh.
 */
export function scanPeriodMs(s: Settings, lastCalls: number): number {
  const wait = s.scanSeconds * 1000
  if (s.ghCallsPerHour <= 0) return wait
  return Math.max(wait, Math.ceil((lastCalls * 3_600_000) / s.ghCallsPerHour))
}

/**
 * Whether this session is to make the scan now: `periodMs` has passed since the last one
 * started, or `mayForce` and the last one was made with other settings; and no other
 * session claimed this one first. A session closed in the middle of its scan holds
 * nothing up: the next period is claimed like any other.
 *
 * The settings of the scan are written before the claim, so of the sessions one change in
 * /config reloads together, those that come after the first find them current and do not
 * scan.
 */
async function claimScan($: EngineInterface, periodMs: number, signature: string, mayForce: boolean): Promise<boolean> {
  const started = await $.store.get(SCAN_STARTED, { isVersioned: true })
  const now = await $.clock.now()
  const isStale = mayForce && (await $.store.get(SCAN_SETTINGS)) !== signature
  if (!isStale && now - Number(started.value ?? 0) < periodMs) return false
  await $.store.set(SCAN_SETTINGS, signature)
  return (await $.store.set(SCAN_STARTED, now, { ifVersion: started.version })).isSet
}

/** What the last scan found, made by this session when one is due; null before the first. */
async function sharedScan(
  $: EngineInterface,
  roots: readonly string[],
  s: Settings,
  mayForce: boolean,
): Promise<Branches | null> {
  const last = ((await $.store.get(SCAN_RESULT)) ?? null) as Branches | null
  if (await claimScan($, scanPeriodMs(s, last?.ghCalls ?? 0), scanSignature(s), mayForce)) {
    await $.store.set(SCAN_RESULT, await scanBranches($, roots, s).catch(err => failed(String(err))))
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

/**
 * The pill's counters, left to right; a counter at zero, or one the settings turn off,
 * is left out.
 */
export function pillItems(
  sessions: Counts | null,
  work: Branches | null,
  s: Settings,
  roots: readonly string[],
): PillItem[] {
  return painted(unpainted(sessions, work, s, roots))
}

function unpainted(sessions: Counts | null, work: Branches | null, s: Settings, roots: readonly string[]): PillItem[] {
  const texts = TEXTS[s.language]
  const items: PillItem[] = []
  const counter = (key: string, look: Counter, figure: string, isDim = false): PillItem => ({
    key,
    color: s.look[look].color,
    text: `${s.look[look].glyph} ${figure}`,
    isDim,
    title: '',
    entries: [],
  })
  const places: Places = { repos: work?.repos ?? [], roots }
  const rows = sessions?.rows ?? []
  const dots = (
    [
      { key: 'needs-input', look: 'waiting', state: 'needs_input', title: texts.waiting, count: sessions?.needsInput ?? 0 },
      { key: 'unread', look: 'unread', state: 'unread', title: texts.unread, count: sessions?.unread ?? 0 },
      { key: 'working', look: 'working', state: 'working', title: texts.working, count: sessions?.working ?? 0 },
    ] as const
  ).filter(d => s.show[d.look])
  // A source that failed shows its question mark, so a blank pill means zero; with no
  // session counter left to draw, there is nothing the mark would stand for.
  if (sessions?.error) {
    if (dots.length > 0) items.push(counter('sessions', 'working', '?', true))
  } else {
    for (const d of dots) {
      if (d.count === 0) continue
      items.push({
        ...counter(d.key, d.look, String(d.count)),
        title: d.title,
        entries: stateEntries(rows, d.state, places, texts),
      })
    }
  }
  if (!work || (!s.show.branches && !s.show.prs)) return items
  if (work.error) {
    // The mark goes to the first counter the scan feeds that is still drawn.
    items.push(s.show.branches ? counter('branches', 'branches', '?', true) : counter('open-prs', 'prs', '?', true))
    return items
  }
  const open = work.openPrs ?? []
  const unscanned = failedEntries(work.failedRepos ?? [], texts)
  // A repository that could not be scanned draws the counter even at zero, so its line
  // in the list is reachable rather than silently dropped.
  if (s.show.branches && (work.count > 0 || unscanned.length > 0)) {
    items.push({
      ...counter('branches', 'branches', String(work.count)),
      title: texts.branches,
      entries: [...branchEntries(work.items ?? [], rows, places, texts), ...unscanned],
    })
  }
  // With the branch counter off, the PR counter is the one that names those repositories.
  const underPrs = s.show.branches ? [] : unscanned
  if (s.show.prs && (open.length > 0 || underPrs.length > 0)) {
    items.push({
      ...counter('open-prs', 'prs', String(open.length)),
      title: texts.prs,
      entries: [...prEntries(open, rows, places, texts), ...underPrs],
    })
  }
  return items
}

export type Platform = 'windows' | 'mac' | 'linux'

/** The system that is not Windows, from the name it says to `uname`. */
export function unixOf(uname: string): Platform {
  return uname.trim() === 'Darwin' ? 'mac' : 'linux'
}

/** The system the mod runs on: Windows is known by its own variable, any other is asked its name. */
async function platform($: EngineInterface): Promise<Platform> {
  if ((await $.env.get('OS')) === 'Windows_NT') return 'windows'
  return unixOf((await $.process.run(['uname'])).stdout)
}

/**
 * The data folder of the app a session runs in, when it is not the usual one: a second account
 * is an app started with `--user-data-dir`. '' for the usual folder, or when it is not known.
 *
 * The app keeps the sessions' `program` in `<data folder>\claude-code\<version>\`. `local` and
 * `roaming` are `LOCALAPPDATA` and `APPDATA`, where Windows keeps the usual folder.
 */
export function otherProfile(program: string, local: string, roaming: string): string {
  const folder = /(.+)\\claude-code\\\d/.exec(program)?.[1] ?? ''
  const lower = folder.toLowerCase()
  const isUsual =
    lower === `${roaming}\\Claude`.toLowerCase() ||
    [`${local}\\Claude-Data\\`, `${local}\\Packages\\`].some(parent => lower.startsWith(parent.toLowerCase()))
  return isUsual ? '' : folder
}

/** The command that hands a link to the system, which opens it in the app registered for it. */
export function opener(platform: Platform, link: string): string[] {
  if (platform === 'windows') return ['explorer.exe', link]
  return [platform === 'mac' ? 'open' : 'xdg-open', link]
}

/**
 * Prints the path of the session's own program: of the processes PowerShell was started by,
 * the first the app keeps in its data folder. The engine shows a mod no variable that names it.
 */
const FIND_PROGRAM = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '$id = $PID',
  'foreach ($step in 1..8) {' +
    " $process = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id);" +
    " if ($process.ExecutablePath -match '\\\\claude-code\\\\\\d') { $process.ExecutablePath; break };" +
    ' $id = $process.ParentProcessId }',
].join('; ')

/** The path of the session's program on Windows, '' until it was found. */
type Program = { path: string }

/**
 * The command that opens a link in the app this session runs in. Windows hands every link to
 * the app with the usual data folder, which does not hold the sessions of another account: an
 * app with its own folder is started again with that folder, and the one already running there
 * takes the link.
 */
async function openerHere($: EngineInterface, program: Program, link: string): Promise<string[]> {
  const system = await platform($)
  if (system !== 'windows') return opener(system, link)
  program.path ||= (
    await $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', FIND_PROGRAM])
  ).stdout
  const local = (await $.env.get('LOCALAPPDATA')) ?? ''
  const profile = otherProfile(program.path, local, (await $.env.get('APPDATA')) ?? '')
  if (profile === '') return opener(system, link)
  return [`${local}\\Microsoft\\WindowsApps\\claude-desktop.exe`, `--user-data-dir=${profile}`, '--', link]
}

/**
 * Opens a session through the app's own link for it: in the pane that shows it already, else in
 * place of another session.
 */
async function openLink($: EngineInterface, program: Program, row: SessionRef): Promise<void> {
  if (row.link.startsWith('claude://')) await $.process.run(await openerHere($, program, row.link))
}

/** The text one of the app's tools answers, most often JSON, or undefined when it failed. */
async function appAnswer(
  $: EngineInterface,
  server: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<string | undefined> {
  const result = await $.mcp.call(server, tool, args)
  const block = result.content.find(c => c.type === 'text')
  return !result.isError && block?.type === 'text' ? block.text : undefined
}

/** The session the mod runs in, as the app knows it; fails where the app cannot say. */
async function thisSession($: EngineInterface): Promise<{ id: string; state: string; asker: Asker }> {
  const row = JSON.parse((await appAnswer($, SERVER, 'get_session', { session_id: 'self' })) ?? '') as Row
  if (!row.sessionId) throw new Error('the app names no session')
  const asker = { title: row.title ?? '', cwd: row.cwd ?? '', link: row.link ?? '' }
  return { id: row.sessionId, state: row.state ?? '', asker }
}

/** One pane of a window, as get_window_layout spells it; no session in a page's. */
type Pane = { session_id?: string; focused?: boolean }
type Panes = { panes: Pane[] }

/** The sessions in the panes of the app's windows, by where they are. */
type Shown = {
  shown: Set<string>
  /** Those in the pane the person is in, one a window. */
  active: Set<string>
  /** Those in the main window's grid. */
  grid: Set<string>
}

/** The sessions in the panes of the app's windows; fails where the app cannot say. */
async function sessionsInPanes($: EngineInterface): Promise<Shown> {
  const layout = JSON.parse((await appAnswer($, WINDOWS, 'get_window_layout', {})) ?? '') as {
    main_window: Panes
    popout_windows: { windows?: Panes[] }
  }
  const panes = [layout.main_window, ...(layout.popout_windows.windows ?? [])].flatMap(w => w.panes)
  const ids = (among: Pane[]) => new Set(among.flatMap(pane => pane.session_id ?? []))
  return { shown: ids(panes), active: ids(panes.filter(pane => pane.focused)), grid: ids(layout.main_window.panes) }
}

/**
 * Opens a session in a pane of its own in the main window's grid. One that is there already is
 * gone to, through its link. What the app refuses is said and goes no further: the link would
 * put the session in place of another, which is what was not asked for.
 */
async function openBeside($: EngineInterface, program: Program, row: SessionRef, s: Settings): Promise<void> {
  const isInGrid = await sessionsInPanes($).then(panes => panes.grid.has(row.id), () => false)
  if (isInGrid) return openLink($, program, row)
  const args = { session_id: row.id, target: 'split' }
  const answer = await appAnswer($, WINDOWS, 'open_session_in', args).catch(() => undefined)
  if (answer === undefined) $.ui.toast(TEXTS[s.language].notBeside)
}

/** The id of the session the mod runs in, '' until it was needed. */
type Me = { id: string }

/** What the sessions left in the store, and this session's own row when it is to be counted. */
type Notes = { asking: Set<string>; finished: Set<string>; own: SessionRef | null }

/**
 * The sessions whose question waits, and those that finished in a pane the person has not
 * gone to since; `listed` is what list_sessions answered. A counter that is turned off has
 * none: each session then keeps the dot the app gives it.
 */
async function notes($: EngineInterface, me: Me, s: Settings, listed: string): Promise<Notes> {
  // Without the store nothing is known, and every session keeps the dot the app gives it.
  const keys = await $.store.keys().catch(() => [])
  const left = (prefix: string, isShown: boolean) =>
    new Set(isShown ? keys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)) : [])
  const asking = left(QUESTION, s.show.waiting)
  let finished = left(FINISHED, s.show.unread)
  if (asking.size + finished.size === 0) return { asking, finished, own: null }
  me.id ||= await thisSession($).then(self => self.id, () => '')
  // One archived since, or of the app's other profile, is not worth a look at the windows.
  finished = await unseen($, new Set([...finished].filter(id => id === me.id || listed.includes(id))))
  return { asking, finished, own: await ownRow($, me, asking, finished) }
}

/** The sessions of `finished` the person has not gone to; the others are read, for good. */
async function unseen($: EngineInterface, finished: Set<string>): Promise<Set<string>> {
  if (finished.size === 0) return finished
  const active = await sessionsInPanes($).then(panes => panes.active, () => new Set<string>())
  for (const id of finished) {
    if (!active.has(id)) continue
    finished.delete(id)
    await $.store.delete(FINISHED + id)
  }
  return finished
}

/** This session's own row, which the app leaves out of its list, when it asked or finished. */
async function ownRow($: EngineInterface, me: Me, asking: Set<string>, finished: Set<string>): Promise<SessionRef | null> {
  // No branch and no PR: this session is tied to neither.
  const row = (asker: Asker, state: string) => ({ ...asker, id: me.id, branch: '', prNumber: 0, state })
  if (asking.has(me.id)) {
    const asker = (await $.store.get(QUESTION + me.id)) as Asker | undefined
    return asker ? row(asker, 'needs_input') : null
  }
  if (!finished.has(me.id)) return null
  // It may be at work again, in the background.
  const self = await thisSession($).catch(() => null)
  return self?.state === 'idle' ? row(self.asker, 'unread') : null
}

/** Leaves this session's question for every session to count. */
async function ask($: EngineInterface, me: Me): Promise<void> {
  const { id, asker } = await thisSession($)
  me.id = id
  await $.store.set(QUESTION + id, asker)
}

/** Leaves word that this session finished, when it is in a pane and the person in another. */
async function finish($: EngineInterface, me: Me): Promise<void> {
  me.id ||= (await thisSession($)).id
  const { shown, active } = await sessionsInPanes($)
  if (shown.has(me.id) && !active.has(me.id)) await $.store.set(FINISHED + me.id, true)
  else await $.store.delete(FINISHED + me.id)
}

/** Takes this session's question back: it was answered, or the last turn asked none. */
async function settle($: EngineInterface, me: Me): Promise<void> {
  me.id ||= (await thisSession($)).id
  await $.store.delete(QUESTION + me.id)
}

/** Whether a turn starts with a prompt: alone, or on lines of its own among others. */
const opensWith = (turn: string, prompt: string) => `\n${turn}\n`.includes(`\n${prompt}\n`)

export const register: Register = (on, options) => {
  const settings = settingsFrom(options)
  const me: Me = { id: '' }
  const program: Program = { path: '' }
  /** The prompt the person typed while a turn ran, until a turn starts with it. */
  let queued: string | null = null

  on('session.start', async ($, e, next) => {
    const poll = async () => {
      let value: Counts
      try {
        const text = await appAnswer($, SERVER, 'list_sessions', { limit: 200 })
        if (text === undefined) {
          value = { needsInput: 0, unread: 0, error: 'list_sessions failed' }
        } else {
          const { asking, finished, own } = await notes($, me, settings, text)
          value = tally(text, asking, finished, own)
        }
      } catch (err) {
        value = { needsInput: 0, unread: 0, error: String(err) }
      }
      if (!isHeld(await read($, counts), value)) await update($, counts, () => value)
    }

    // The first poll after the module loads is the one that may scan ahead of time, when
    // the settings have changed since the last scan; the others keep to the period, so
    // sessions set differently cannot take turns scanning at every poll.
    let isFirst = true
    const pollBranches = async () => {
      const mayForce = isFirst
      isFirst = false
      let value: Branches | null
      try {
        value = await sharedScan($, await codeFolders($, settings), settings, mayForce)
      } catch (err) {
        value = failed(String(err))
      }
      if (!isHeld(await read($, branches), value)) await update($, branches, () => value)
    }

    const pollMs = settings.pollSeconds * 1000
    await poll()
    $.clock.every(pollMs, () => void poll())
    // The scan may wait on the network: it never holds up the session's start.
    void pollBranches()
    $.clock.every(pollMs, () => void pollBranches())

    return next(e)
  })

  // The wrap-up says what the turn ends on: a question that waits, or nothing. It answers the
  // same whether or not the question could be left for the other sessions.
  on('tool.call', { tool: WRAP_UP }, async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined || done.deny !== undefined || done.isError) return done
    const question = (e as { ask?: unknown }).ask
    const isAsked = typeof question === 'string' && question.trim() !== ''
    await (isAsked ? ask($, me) : settle($, me)).catch(() => undefined)
    return done
  })

  // Whatever the person says next answers the question, or drops it. One typed while a turn
  // runs may wait for that turn's end, and so for a question asked after it.
  on('prompt.submit', async ($, e, next) => {
    const entered = await next(e)
    if (entered.drop !== undefined || e.isMeta || NOT_THE_PERSON.includes(e.origin.kind)) return entered
    queued = e.turnId === undefined ? null : e.text
    // It is read too, whatever it finished.
    await settle($, me).then(() => $.store.delete(FINISHED + me.id)).catch(() => undefined)
    return entered
  })

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    if (e.agentId !== undefined || queued === null || !opensWith(e.text, queued)) return started
    queued = null
    await settle($, me).catch(() => undefined)
    return started
  })

  // The app takes a session it shows as read, even in a pane beside the one the person is in.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && settings.show.unread) await finish($, me).catch(() => undefined)
    return done
  })

  // A pill the app gave up on stays dead under its key until the mod is loaded again, even when
  // the machine was only busy for a moment: another key draws a new one. Two windows failing
  // together write the same count.
  on('ui.fault', async ($, e, next) => {
    const earlier = await read($, failures)
    $.clock.after(retryDelay(earlier), () => void update($, failures, () => earlier + 1))
    return next(e)
  })

  // A press in the pill names a session, and whether it opens beside the others.
  // The post comes from code, so only a session the app listed is opened.
  on('ui.message', async ($, e, next) => {
    const data = e.data as { open?: unknown; beside?: unknown } | null
    const id = typeof data?.open === 'string' ? data.open : ''
    const rows = (await $.state.get(COUNTS)).value?.rows ?? []
    const row = rows.find(r => r.id === id)
    if (row) await (data?.beside === true ? openBeside($, program, row, settings) : openLink($, program, row))
    return next(e)
  })

  // A cell of width 0 takes no room beside the prompt; the pill floats from it,
  // anchored just above the message box. The cell starts a little past the box's
  // right edge on the desktop, so RIGHT_INSET pulls the text back in line with it.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    const items = pillItems(await read($, counts), await read($, branches), settings, await codeFolders($, settings))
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
    const props = {
      items,
      rows: e.props.floatRows,
      clicks: settings.clicks,
      listLayout: settings.listLayout,
      listBackground: settings.listBackground,
      listHighlight: settings.listHighlight,
    }

    return (
      <Box width={0}>
        <Box position="absolute" anchor="above" right={RIGHT_INSET} bottom={0}>
          <Client key={failed === 0 ? 'pill' : `pill-${failed}`} module="./pill.tsx" props={props} />
        </Box>
      </Box>
    )
  })
}
