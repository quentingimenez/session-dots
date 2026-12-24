import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'


import { codeRoot, combineRepos, isOwnBranch, retryDelay, unmergedBranches } from './register'

// The gutter the desktop gave in a real session: one column, room to float.
const CELL = {
  plugin: 'session-dots',
  component: 'BesidePrompt',
  props: {
    maxColumns: 1,
    floatRows: 14,
    floatColumns: 113,
    isWorking: false,
    view: {},
  },
} as const

const HOME = 'C:\\Users\\me'
/** Where the default setting, `~/code`, leads. */
const ROOT = `${HOME}\\code`

/** Where the tests' clock starts. */
const NOW = 1_800_000_000_000

// Each state has its own count, so a mix-up between states shows.
const SESSIONS = [
  { state: 'needs_input' },
  { state: 'needs_input' },
  { state: 'needs_input' },
  { state: 'unread' },
  { state: 'unread' },
  { state: 'working' },
  { state: 'working' },
  { state: 'working' },
  { state: 'working' },
  { state: 'idle' },
  { state: 'failed' },
  { state: 'unread', isArchived: true },
  { state: 'needs_input', isArchived: true },
  { state: 'working', isArchived: true },
]

/** Sessions as list_sessions spells them, all idle so no dot shows. */
const LINKED = [
  // A worktree session on repoA's open branch, which has open PR #12.
  {
    sessionId: 'local_s1',
    title: 'Work on open',
    cwd: `${ROOT}\\repoA\\.claude\\worktrees\\x`,
    branch: 'feat/open',
    prNumber: 12,
    state: 'idle',
    link: 'claude://claude.ai/epitaxy/local_s1',
  },
  // A session in repoB's own folder, where wip is checked out: like an old "clone the
  // repository" session, nothing says it works on wip, so it is tied to nothing.
  {
    sessionId: 'local_s2',
    title: 'Wip in B',
    cwd: `${ROOT}\\repoB`,
    state: 'idle',
    link: 'claude://claude.ai/epitaxy/local_s2',
  },
  // A session in repoA's own folder, where main is checked out: tied to nothing.
  {
    sessionId: 'local_s3',
    title: 'Root A',
    cwd: `${ROOT}\\repoA`,
    state: 'idle',
    link: 'claude://claude.ai/epitaxy/local_s3',
  },
  // A worktree of repoB on a branch named like repoA's: tied to nothing of repoA.
  {
    sessionId: 'local_s4',
    title: 'Same name elsewhere',
    cwd: `${ROOT}\\repoB\\.claude\\worktrees\\y`,
    branch: 'feat/open',
    state: 'idle',
    link: 'claude://claude.ai/epitaxy/local_s4',
  },
  // A worktree of repoB on wip, which has work and no PR.
  {
    sessionId: 'local_s6',
    title: 'Wip worktree',
    cwd: `${ROOT}\\repoB\\.claude\\worktrees\\z`,
    branch: 'wip',
    state: 'idle',
    link: 'claude://claude.ai/epitaxy/local_s6',
  },
]

// A session in repoA's own folder (main checked out) whose PR is #12: tied by number.
const BY_NUMBER = {
  sessionId: 'local_s5',
  title: 'PR follow-up',
  cwd: `${ROOT}\\repoA`,
  prNumber: 12,
  state: 'idle',
  link: 'claude://claude.ai/epitaxy/local_s5',
}

const answer = (rows: unknown) => () => ({
  value: { content: [{ type: 'text', text: JSON.stringify(rows) }], isError: false },
})

const ran = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

/**
 * Two repositories under the code folder, a plain folder and a file:
 * repoA (default main, main checked out) has a branch with my open PR #12's work, one
 * squash-merged, one with nothing of its own, one with a collaborator's open PR, a bot's
 * open PR and one gh names no author for; repoB (default master, wip checked out) has
 * unpushed work on master, which is not counted, and wip, with work and no PR.
 * gh is signed in as `me`.
 */
type Host = {
  ghFails?: boolean
  /** gh lists pull requests, and cannot say which account it is signed in to. */
  whoFails?: boolean
  /** The variable that names the home folder is unset. */
  homeless?: boolean
  /** The code folder cannot be read. */
  listFails?: boolean
  quiet?: boolean
  /** What the store the sessions share holds at the start; null when the test answers it itself. */
  store?: Record<string, unknown> | null
  ghCalls: string[]
  opened: string[]
  /** The folders listed for repositories, slashes forward. */
  listed: string[]
  /** The folders git and gh ran in, slashes forward. */
  ranIn: Set<string>
}

function fakeHost(on: Parameters<TestBody>[1], host: Host) {
  mock.env(on, host.homeless ? {} : { USERPROFILE: HOME })
  on('fs.list', (_, e) => (host.listed.push(e.path.replace(/\\/g, '/')), host.listFails) ? { deny: 'no such folder' } : ({
    value: [
      { name: 'repoA', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
      { name: 'repoB', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
      { name: 'plain', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
      { name: 'notes.txt', kind: 'file', size: 1, mtimeMs: 0, isLink: false },
    ],
  }))
  // The engine hands paths over in the platform's spelling: backslashes on Windows.
  on('fs.exists', (_, e) => ({ value: /repo[AB][\\/]\.git$/.test(e.path) }))
  on('process.run', (_, e) => {
    const repo = (e.init?.cwd ?? '').endsWith('repoA') ? 'A' : 'B'
    const [cmd, sub] = e.argv
    if (cmd === 'explorer.exe') {
      host.opened.push(e.argv[1] ?? '')
      return ran('', 1)
    }
    // The account is the same in every repository: asked outside them all.
    if (cmd === 'gh' && sub === 'api') {
      host.ghCalls.push('user')
      const isAsked = e.argv.join(' ') === 'gh api user --jq .login'
      return isAsked && !host.ghFails && !host.whoFails ? ran('me\n') : ran('', 1)
    }
    host.ranIn.add((e.init?.cwd ?? '').replace(/\\/g, '/'))
    if (cmd === 'git' && sub === 'symbolic-ref') {
      return ran(repo === 'A' ? 'origin/main\n' : 'origin/master\n')
    }
    if (cmd === 'git' && sub === 'branch') {
      return ran(repo === 'A' ? 'main\n' : 'wip\n')
    }
    if (cmd === 'git' && sub === 'for-each-ref') {
      if (host.quiet) return ran(repo === 'A' ? 'main 0 0\n' : 'master 0 0\n')
      return ran(
        repo === 'A'
          ? 'main 0 0\nfeat/open 2 0\nfeat/squashed 1 3\nfeat/done 0 4\nfeat/theirs 1 0\n'
          : 'master 1 0\nwip 3 0\n',
      )
    }
    if (cmd === 'git' && sub === 'config') return ran('me@example.com\n')
    if (cmd === 'git' && sub === 'log') return ran('me@example.com\n')
    if (cmd === 'gh') {
      const state = e.argv[e.argv.indexOf('--state') + 1]
      host.ghCalls.push(`${repo}:${state}`)
      if (host.ghFails) return ran('', 1)
      if (state === 'merged') return ran(repo === 'A' ? '[{"headRefName":"feat/squashed"}]' : '[]')
      if (host.quiet || repo === 'B') return ran('[]')
      return ran(
        JSON.stringify([
          { number: 12, headRefName: 'feat/open', title: 'Open work', author: { login: 'me', is_bot: false } },
          { number: 13, headRefName: 'bump', title: 'Bump', author: { login: 'app/dependabot', is_bot: true } },
          // A collaborator's PR, on a branch I have locally with a commit of mine.
          { number: 14, headRefName: 'feat/theirs', title: 'Their work', author: { login: 'other', is_bot: false } },
          { number: 15, headRefName: 'orphan', title: 'Orphan' },
        ]),
      )
    }
    return ran('', 1)
  })
}

// The pill is drawn by the Client keyed "pill": a search names it to look inside.
type Ui = { findAll: (q: { type: 'Text'; in: 'pill' }) => Promise<{ text: string }[]> }
const Q = { type: 'Text', in: 'pill' } as const

const tick = () =>
  new Promise(r => (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }).setTimeout(() => r(null), 10))

/** Waits until the drawing holds `want` texts (or a second has passed), then answers them. */
/** The pill's words, its blank separators left out. */
async function shown(ui: Ui) {
  // The pill draws its blanks as U+2800 (see the test on drawn cells): read them as spaces.
  return (await ui.findAll(Q)).map(t => t.text.replace(/⠀/g, ' ')).filter(t => t.trim() !== '')
}

async function texts(ui: Ui, want: number) {
  for (let i = 0; i < 100; i++) {
    const found = await shown(ui)
    if (found.length >= want) return found
    await tick()
  }
  return shown(ui)
}

/** Waits until `ok` holds, up to a second. */
async function until(ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) await tick()
}

async function start($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], rows: unknown, host: Host) {
  on('mcp.call', answer(rows))
  const clock = mock.clock(on, { now: NOW })
  if (host.store !== null) mock.store(on, host.store)
  fakeHost(on, host)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return clock
}

const newHost = (more: Partial<Host> = {}): Host => ({ ghCalls: [], opened: [], listed: [], ranIn: new Set(), ...more })

test('a branch counts when it has its own commits and no merged PR', () => {
  const refs = 'main 0 0\nfeat/open 2 0\nfeat/squashed 1 3\nfeat/done 0 4\nfeat/closed 1 0\n'
  expect(unmergedBranches(refs, ['feat/squashed'], 'main')).toEqual(['feat/open', 'feat/closed'])
})

test('the default branch never counts, even with unpushed commits', () => {
  expect(unmergedBranches('master 2 0\n', [], 'master')).toEqual([])
})


test("a branch whose own commits are all someone else's is not counted", () => {
  // `git log --format=%ae <base>..<branch>`: a collaborator's branch checked out locally.
  expect(isOwnBranch('other@users.noreply.github.com\nother@users.noreply.github.com\n', 'me@example.com')).toBe(false)
})

test('a branch with at least one commit of mine is counted, whatever the case of the address', () => {
  expect(isOwnBranch('other@example.com\nMe@Example.com\n', 'me@example.com')).toBe(true)
})

test('with no address of mine configured, no branch is hidden', () => {
  expect(isOwnBranch('other@example.com\n', '')).toBe(true)
})

test('a repository whose scan failed is left out, the others still count', () => {
  const a = { items: [{ repo: 'repoA', name: 'wip' }], openPrs: [{ repo: 'repoA', number: 7, head: 'wip2', title: 'Seven' }] }
  const got = combineRepos([
    { repo: 'repoA', scan: a },
    { repo: 'broken', scan: null },
    { repo: 'repoB', scan: { items: [{ repo: 'repoB', name: 'draft' }], openPrs: [] } },
  ])
  expect(got.error).toBe(null)
  expect(got.count).toBe(2)
  expect(got.names).toEqual(['repoA/wip', 'repoB/draft'])
  expect(got.openPrs).toEqual(a.openPrs)
  expect(got.failedRepos).toEqual(['broken'])
})

test('a question mark is kept for the case where no repository could be scanned', () => {
  const got = combineRepos([
    { repo: 'repoA', scan: null },
    { repo: 'repoB', scan: null },
  ])
  expect(got.error).not.toBe(null)
  expect(got.count).toBe(0)
})

test('a repository with nothing to report is no failure', () => {
  const got = combineRepos([
    { repo: 'repoA', scan: { items: [], openPrs: [] } },
    { repo: 'broken', scan: null },
  ])
  expect(got.error).toBe(null)
  expect(got.failedRepos).toEqual(['broken'])
})

test('the pill counts sessions, then branches without a PR, then open PRs', async ($, on) => {
  await start($, on, SESSIONS, newHost())

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...CELL, surface })
    // Yellow (waiting), blue (unread), grey (working), purple (branches with no PR), green
    // (my open PRs). repoA's feat/open has open PR #12: it is the green counter's, not the
    // purple's. feat/theirs has a collaborator's open PR: it is neither's.
    expect(await texts(ui, 5)).toEqual(['● 3', '● 2', '● 4', '⎇ 1', '↑ 1'])
    await ui.unmount()
  }
})

test('a counter at zero is not drawn', async ($, on) => {
  const host = newHost({ quiet: true })
  await start($, on, [{ state: 'unread' }, { state: 'idle' }], host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['● 1'])
  await until(() => new Set(host.ghCalls).size >= 3)
  // No branch had work of its own, so GitHub was asked for its account and open PRs alone
  // (the scan may have run more than once by now).
  expect([...new Set(host.ghCalls)].sort()).toEqual(['A:open', 'B:open', 'user'])
  await ui.unmount()
})

test('nothing is drawn when every counter is zero', async ($, on) => {
  await start($, on, [{ state: 'idle' }], newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // Give the scan time to land, then check that no pill was drawn at all.
  for (let i = 0; i < 30; i++) await tick()
  expect(await ui.findAll({ type: 'Client' })).toEqual([])
  expect(await ui.findAll({ type: 'Text' })).toEqual([])
  await ui.unmount()
})

test('a failed session call shows a question mark', async ($, on) => {
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  mock.clock(on, { now: NOW })
  mock.store(on)
  fakeHost(on, newHost({ quiet: true }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['● ?'])
  await ui.unmount()
})

test('a failed GitHub call shows a question mark, not a count that may be wrong', async ($, on) => {
  await start($, on, [{ state: 'idle' }], newHost({ ghFails: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⎇ ?'])
  await ui.unmount()
})

test("an account gh cannot name shows a question mark, not everyone's PRs", async ($, on) => {
  await start($, on, [{ state: 'idle' }], newHost({ whoFails: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⎇ ?'])
  await ui.unmount()
})

test('hovering the purple counter lists the branches without a PR and their sessions', async ($, on) => {
  await start($, on, LINKED, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // The pill reads "⎇ 1 ↑ 1": the purple counter takes cells 0 to 2 of row 0.
  expect(await texts(ui, 2)).toEqual(['⎇ 1', '↑ 1'])
  await ui.pointer({ type: 'move', x: 1, y: 0 })

  // The session in repoB's own folder (s2) is not tied: only the worktree on wip is.
  expect(await texts(ui, 4)).toEqual(['Branches sans PR, pas sur main', 'repoB/wip · Wip worktree', '⎇ 1', '↑ 1'])

  // Leaving the pill takes the list away.
  await ui.pointer({ type: 'leave', x: 0, y: 0 })
  await until(() => false)
  expect((await shown(ui))).toEqual(['⎇ 1', '↑ 1'])
  await ui.unmount()
})

test('clicking a line of the list opens its session', async ($, on) => {
  const host = newHost()
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  await texts(ui, 4)
  // Row 1 is the list's first line, under its title; moving onto it keeps the list.
  await ui.pointer({ type: 'move', x: 3, y: 1 })
  for (let i = 0; i < 5; i++) await tick()
  expect((await shown(ui)).length).toBe(4)
  await ui.pointer({ type: 'down', x: 3, y: 1, button: 'left' })

  await until(() => host.opened.length > 0)
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s6'])
  await ui.unmount()
})

test("hovering the green counter lists my open PRs, not a collaborator's or a bot's", async ($, on) => {
  await start($, on, LINKED, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  // "↑ 1" takes cells 4 to 6 of "⎇ 1 ↑ 1".
  await ui.pointer({ type: 'move', x: 5, y: 0 })

  // Of repoA's four open PRs only #12 is the signed-in account's.
  // s4, repoB's worktree on a branch named like the PR's, is not tied to repoA's PR.
  expect(await texts(ui, 4)).toEqual(['PR ouvertes, pas encore mergées', 'repoA #12 · Work on open', '⎇ 1', '↑ 1'])
  await ui.unmount()
})

test('a session is tied to an open PR by its number alone', async ($, on) => {
  await start($, on, [...LINKED, BY_NUMBER], newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.pointer({ type: 'move', x: 5, y: 0 })

  expect(await texts(ui, 5)).toEqual([
    'PR ouvertes, pas encore mergées',
    'repoA #12 · Work on open',
    'repoA #12 · PR follow-up',
    '⎇ 1',
    '↑ 1',
  ])
  await ui.unmount()
})

test('clicking a counter tied to one session opens it', async ($, on) => {
  const host = newHost()
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'left' })

  await until(() => host.opened.length > 0)
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s1'])
  await ui.unmount()
})

test('a post naming an unknown session opens nothing', async ($, on) => {
  const host = newHost()
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.post({ open: 'local_nobody' })
  await ui.post({ open: 'local_s1', link: 'https://example.com' })

  await until(() => host.opened.length > 1)
  // Only the app's own link for a session it listed is ever opened.
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s1'])
  await ui.unmount()
})

test('a value stored by an earlier version still draws', async ($, on) => {
  mock.env(on, { USERPROFILE: HOME })
  // What the previous version left in $.state survives the reload: no working count,
  // no session rows, branches with neither split names nor open PRs.
  // Nothing else was written.
  const left: Record<string, unknown> = {
    counts: { needsInput: 1, unread: 0, error: null },
    branches: { count: 1, names: ['repoA/x'], error: null },
  }
  on('state.get', (_, e) => ({ value: { value: left[e.key], version: e.key in left ? 1 : 0 } }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 2)).toEqual(['● 1', '⎇ 1'])
  await ui.unmount()
})

/** Sessions at work, waiting and finished, each with what opens it. */
const DOTTED = [
  { sessionId: 'local_w1', title: 'Ask first', cwd: `${ROOT}\\repoA`, state: 'needs_input', link: 'claude://claude.ai/epitaxy/local_w1' },
  { sessionId: 'local_w2', title: 'Ask second', cwd: 'C:\\elsewhere', state: 'needs_input', link: 'claude://claude.ai/epitaxy/local_w2' },
  { sessionId: 'local_u1', title: 'Done', cwd: `${ROOT}\\repoB\\.claude\\worktrees\\q`, state: 'unread', link: 'claude://claude.ai/epitaxy/local_u1' },
  { sessionId: 'local_r1', title: 'Busy', cwd: `${ROOT}\\repoA`, state: 'working', link: 'claude://claude.ai/epitaxy/local_r1' },
  { sessionId: 'local_i1', title: 'Quiet', cwd: `${ROOT}\\repoA`, state: 'idle', link: 'claude://claude.ai/epitaxy/local_i1' },
  { sessionId: 'local_a1', title: 'Archived ask', cwd: `${ROOT}\\repoA`, state: 'needs_input', isArchived: true, link: 'claude://claude.ai/epitaxy/local_a1' },
]

test('hovering each dot lists its sessions', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // "● 2 ● 1 ● 1": yellow takes cells 0 to 2, blue 4 to 6, grey 8 to 10.
  expect(await texts(ui, 3)).toEqual(['● 2', '● 1', '● 1'])

  await ui.pointer({ type: 'move', x: 1, y: 0 })
  expect(await texts(ui, 6)).toEqual([
    'En attente de réponse',
    'repoA · Ask first',
    'Ask second',
    '● 2',
    '● 1',
    '● 1',
  ])
  // The list grows up and left from the pill, which stays put on screen: with yellow's list
  // open (23 cells wide: its title and padding) the 11-cell pill starts at cell 12 of row 3.
  await ui.pointer({ type: 'move', x: 12 + 5, y: 3 })
  expect(await texts(ui, 5)).toEqual(['Terminées, pas encore lues', 'repoB · Done', '● 2', '● 1', '● 1'])
  // Blue's list is 28 cells wide, one line long: the pill starts at cell 17 of row 2.
  await ui.pointer({ type: 'move', x: 17 + 9, y: 2 })
  expect(await texts(ui, 5)).toEqual(['En cours', 'repoA · Busy', '● 2', '● 1', '● 1'])
  await ui.unmount()
})

test('clicking a dot opens its session when it has one, a line of its list otherwise', async ($, on) => {
  const host = newHost({ quiet: true })
  await start($, on, DOTTED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  // Yellow holds two sessions: a click on it picks neither.
  await ui.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
  // Blue holds one: a click opens it.
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'left' })
  await until(() => host.opened.length > 0)
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_u1'])

  // The second line of yellow's list is Ask second.
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  await texts(ui, 6)
  await ui.pointer({ type: 'move', x: 1, y: 2 })
  await ui.pointer({ type: 'down', x: 1, y: 2, button: 'left' })
  await until(() => host.opened.length > 1)
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_u1', 'claude://claude.ai/epitaxy/local_w2'])
  await ui.unmount()
})

test('the pill row holds no space, so the app hands over the pointer on every cell', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  // The desktop passes the pointer through every space character, inside a Text too
  // (seen in the app: no event between "●" and "1"), and through layout gaps. So every
  // cell of the row is drawn, its blanks as U+2800, a blank that is no space.
  const row = (await ui.findAll(Q)).map(t => t.text).join('')
  expect(row).toBe('●⠀2⠀●⠀1⠀●⠀1')
  expect(row).not.toMatch(/\s/)
  await ui.unmount()
})

test('the blank between two counters keeps the open list', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  await texts(ui, 6)
  // Yellow's list open: the pill starts at cell 12 of row 3, its first blank at cell 15.
  await ui.pointer({ type: 'move', x: 12 + 3, y: 3 })
  for (let i = 0; i < 5; i++) await tick()
  expect((await shown(ui))[0]).toBe('En attente de réponse')
  await ui.pointer({ type: 'move', x: 12 + 4, y: 3 })
  expect(await texts(ui, 5)).toEqual(['Terminées, pas encore lues', 'repoB · Done', '● 2', '● 1', '● 1'])
  await ui.unmount()
})

/** The lines of the open list drawn highlighted. */
async function highlighted(ui: { findAll: (q: { type: 'Box'; in: 'pill' }) => Promise<{ props: Record<string, unknown>; text: string }[]> }) {
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  return boxes.filter(b => b.props.backgroundColor === '#3a3a3a').map(b => b.text)
}

test('the line of the list under the pointer is highlighted, and it alone', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  await texts(ui, 6)
  expect(await highlighted(ui)).toEqual([])

  // Rows 1 and 2 are yellow's two lines, under its title.
  await ui.pointer({ type: 'move', x: 1, y: 2 })
  for (let i = 0; i < 5; i++) await tick()
  expect(await highlighted(ui)).toEqual(['Ask second'])
  await ui.pointer({ type: 'move', x: 1, y: 1 })
  for (let i = 0; i < 5; i++) await tick()
  expect(await highlighted(ui)).toEqual(['repoA · Ask first'])

  // Back on the pill (row 3, from cell 12), the list stays and no line is lit.
  await ui.pointer({ type: 'move', x: 12 + 1, y: 3 })
  for (let i = 0; i < 5; i++) await tick()
  expect((await shown(ui))[0]).toBe('En attente de réponse')
  expect(await highlighted(ui)).toEqual([])
  await ui.unmount()
})

/** What another session's scan left in the store: two branches, none of them the fake host's. */
const SHARED = {
  count: 2,
  names: ['repoC/one', 'repoC/two'],
  items: [
    { repo: 'repoC', name: 'one' },
    { repo: 'repoC', name: 'two' },
  ],
  openPrs: [],
  failedRepos: [],
  error: null,
}

const openCalls = (host: Host) => host.ghCalls.filter(c => c === 'A:open').length
const whoCalls = (host: Host) => host.ghCalls.filter(c => c === 'user').length

test("a session shows another session's recent scan without asking GitHub", async ($, on) => {
  const host = newHost({ store: { 'scan-started': NOW - 59_999, 'scan-result': SHARED } })
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⎇ 2'])
  expect(host.ghCalls).toEqual([])
  await ui.unmount()
})

test('a scan a minute old is made again', async ($, on) => {
  const host = newHost({ store: { 'scan-started': NOW - 60_000, 'scan-result': SHARED } })
  await start($, on, [], host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 2)).toEqual(['⎇ 1', '↑ 1'])
  expect(openCalls(host)).toBe(1)
  // The account is asked for once a scan, not once a repository.
  expect(whoCalls(host)).toBe(1)
  await ui.unmount()
})

test('sessions started together scan once between them', async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 2)).toEqual(['⎇ 1', '↑ 1'])
  expect(openCalls(host)).toBe(1)

  // The three sessions' timers go on for a minute: one more scan, not three.
  await clock.advance(60_000)
  await until(() => openCalls(host) > 1)
  expect(openCalls(host)).toBe(2)
  await ui.unmount()
})

test("another session's scan shows at the next poll, not a minute later", async ($, on) => {
  // Another session has started the scan and not finished it.
  const host = newHost({ store: null })
  const held: Record<string, unknown> = { 'scan-started': NOW }
  on('store.get', (_, e) => ({ value: held[e.key], version: 1 }))
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // Nothing found yet, and no question mark either: no pill at all.
  expect(await ui.findAll({ type: 'Client' })).toEqual([])
  held['scan-result'] = SHARED
  await clock.advance(5_000)
  expect(await texts(ui, 1)).toEqual(['⎇ 2'])
  expect(host.ghCalls).toEqual([])
  await ui.unmount()
})

test('a scan that breaks keeps its question mark until the next scan', async ($, on) => {
  const clock = await start($, on, [], newHost({ listFails: true }))
  await clock.settle()
  // Polls between two scans read what the broken one left, for every session.
  await clock.advance(10_000)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⎇ ?'])
  await ui.unmount()
})

test('a session beaten to the scan by another leaves it alone', async ($, on) => {
  const host = newHost({ store: null })
  let version = 1
  on('store.get', (_, e) => {
    if (e.key !== 'scan-started') return { value: SHARED }
    // Read as due, and claimed by another session before this one's own claim lands.
    return { value: NOW - 60_000, version: version++ }
  })
  on('store.set', (_, e) => {
    const isSet = e.ifVersion === undefined || e.ifVersion === version
    return { value: e.ifVersion === undefined ? undefined : { isSet, version } }
  })
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⎇ 2'])
  expect(host.ghCalls).toEqual([])
  await ui.unmount()
})

test('the code folder may start at home, and is spelled with forward slashes', () => {
  expect(codeRoot('~/code', HOME)).toBe('C:/Users/me/code')
  expect(codeRoot('~\\code\\', HOME)).toBe('C:/Users/me/code')
  expect(codeRoot('~', HOME)).toBe('C:/Users/me')
  expect(codeRoot('D:\\src\\', HOME)).toBe('D:/src')
  expect(codeRoot('D:/src//', HOME)).toBe('D:/src')
  // A tilde is home only as a whole first folder.
  expect(codeRoot('~old/code', HOME)).toBe('~old/code')
  expect(codeRoot('D:/~/code', HOME)).toBe('D:/~/code')
})

test('repositories are looked for in ~/code when nothing is set', async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['C:/Users/me/code'])
})

test('with no home folder to be found, no other folder is scanned in its place', async ($, on) => {
  const host = newHost({ homeless: true })
  const clock = await start($, on, [], host)
  await clock.settle()
  // Left as set, it leads nowhere: the engine reads it from the working folder.
  expect(host.listed).toHaveLength(1)
  expect(host.listed[0]).toMatch(/\/~\/code$/)
})

test('another code folder is scanned, and names its sessions', { options: { codeRoot: 'D:\\src' } }, async ($, on) => {
  const host = newHost({ quiet: true })
  const inside = { sessionId: 'local_d1', title: 'Moved', cwd: 'D:\\src\\repoA', state: 'working', link: 'claude://claude.ai/epitaxy/local_d1' }
  const clock = await start($, on, [inside], host)
  await clock.settle()
  expect(host.listed).toEqual(['D:/src'])
  expect([...host.ranIn]).toEqual(['D:/src/repoA', 'D:/src/repoB'])

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 1)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  expect(await texts(ui, 3)).toEqual(['En cours', 'repoA · Moved', '● 1'])
  await ui.unmount()
})

test('a poll that finds nothing new does not draw the pill again', async ($, on) => {
  let draws = 0
  on('ui.render', { component: 'BesidePrompt' }, (_, e, next) => {
    draws += 1
    return next(e)
  })
  const rows = [{ state: 'unread' }]
  const clock = await start($, on, rows, newHost())
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 3)).toEqual(['● 1', '⎇ 1', '↑ 1'])

  // Each draw is one more the app wants answered within 2 s, however busy the machine is.
  draws = 0
  for (let i = 0; i < 12; i++) await clock.advance(5_000)
  await tick()
  expect(draws).toBe(0)

  // A change still shows at the next poll.
  rows.push({ state: 'unread' })
  await clock.advance(5_000)
  await tick()
  expect(await shown(ui)).toEqual(['● 2', '⎇ 1', '↑ 1'])
  await ui.unmount()
})

// A list of this many branches passes the size a drawing may have: hovering its counter
// fails the pill for real, with the same `ui.fault` as a draw the app got no answer to.
const HUGE = {
  ...SHARED,
  count: 900,
  names: [],
  items: Array.from({ length: 900 }, (_, i) => ({ repo: 'repoC', name: `b${i}` })),
}

/** The counters of the pill drawn now, whatever its key, or null while it is dead. */
async function alive(ui: {
  findAll: (q: { type: 'Client' } | { type: 'Text'; in: string }) => Promise<{ key?: string; text: string }[]>
}) {
  const [client] = await ui.findAll({ type: 'Client' })
  if (!client?.key) return null
  try {
    const found = await ui.findAll({ type: 'Text', in: client.key })
    return { key: client.key, texts: found.map(t => t.text.replace(/⠀/g, ' ')).filter(t => t.trim() !== '') }
  } catch {
    return null
  }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a pill whose drawing failed comes back by itself, later each time (${surface})`, async ($, on) => {
    const clock = await start($, on, [], newHost({ store: { 'scan-started': NOW, 'scan-result': HUGE } }))
    await clock.settle()
    const ui = await $.ui.mount({ ...CELL, surface })
    const fail = async (key: string) => {
      await ui.pointer({ type: 'move', x: 0, y: 0, in: key })
      expect(await alive(ui)).toBe(null)
    }

    const first = await alive(ui)
    expect(first?.texts).toEqual(['⎇ 900'])
    await fail(first!.key)
    await clock.advance(4_999)
    expect(await alive(ui)).toBe(null)
    await clock.advance(1)
    const second = await alive(ui)
    expect(second?.texts).toEqual(['⎇ 900'])

    // A pill that fails every time is not drawn again in a loop: the wait doubles.
    await fail(second!.key)
    await clock.advance(9_999)
    expect(await alive(ui)).toBe(null)
    await clock.advance(1)
    expect((await alive(ui))?.texts).toEqual(['⎇ 900'])
    await ui.unmount()
  })
}

test('one stall that fails the pill in two windows counts as one failure', async ($, on) => {
  const clock = await start($, on, [], newHost({ store: { 'scan-started': NOW, 'scan-result': HUGE } }))
  await clock.settle()
  const windows = [await $.ui.mount({ ...CELL, surface: 'desktop' }), await $.ui.mount({ ...CELL, surface: 'desktop' })]
  for (const ui of windows) await ui.pointer({ type: 'move', x: 0, y: 0 })
  await clock.advance(5_000)
  const keys: string[] = []
  for (const ui of windows) {
    const pill = await alive(ui)
    expect(pill?.texts).toEqual(['⎇ 900'])
    keys.push(pill!.key)
  }
  expect(keys[0]).toBe(keys[1])

  // The second failure waits 10 s, not the 20 s of a third.
  await windows[0]!.pointer({ type: 'move', x: 0, y: 0 })
  await clock.advance(10_000)
  expect((await alive(windows[0]!))?.texts).toEqual(['⎇ 900'])
  for (const ui of windows) await ui.unmount()
})

test('the wait before a failed pill is drawn again doubles up to five minutes', () => {
  expect([0, 1, 2, 5, 6, 7, 5000].map(retryDelay)).toEqual([5_000, 10_000, 20_000, 160_000, 300_000, 300_000, 300_000])
})
