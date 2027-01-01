import type { PluginOptions } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { Branches, Counts } from '../types'
import { repoAt } from './pill-model'

import {
  codeRoot,
  codeRoots,
  combineRepos,
  isCountedPr,
  isIgnored,
  isOwnBranch,
  opener,
  otherProfile,
  pillItems,
  retryDelay,
  scanPeriodMs,
  unixOf,
  unmergedBranches,
} from './register'
import { REPO_COLORS, listFor, repoColors, textOf } from './pill-model'
import { scanSignature, settingsFrom } from './settings'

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
  value: {
    content: [{ type: 'image', data: '', mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(rows) }],
    isError: false,
  },
})

const ran = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

type System = 'windows' | 'mac' | 'linux'

/** The home folder of each system the host can stand for. */
const HOMES: Record<System, string> = { windows: HOME, mac: '/Users/me', linux: '/home/me' }

/**
 * Two repositories under every folder listed, a plain folder and a file:
 * repoA (default main, main checked out) has a branch with my open PR #12's work, one
 * squash-merged, one with nothing of its own, one with a collaborator's open PR, a bot's
 * open PR and one gh names no author for; repoB (default master, wip checked out) has
 * unpushed work on master, which is not counted, and wip, with work and no PR.
 * gh is signed in as `me`. A repository named otherwise, in a `tree`, is like repoB.
 *
 * git and gh answer as the real ones do for what the mod asks of them: `gh pr list`
 * hands back the fields asked for, of thirty pull requests at most unless told how many;
 * `git for-each-ref` lists the refs under the pattern given, in the format given.
 */
type Host = {
  /** The system the host stands for: Windows when left out. */
  system?: System
  /** The environment, when it is not the system's usual one. */
  env?: Record<string, string>
  ghFails?: boolean
  /** gh fails in this repository alone. */
  ghFailsIn?: 'A' | 'B'
  /** gh is not installed: it cannot be started at all. */
  ghMissing?: boolean
  /** `git for-each-ref` fails in this repository alone. */
  refsFailIn?: 'A' | 'B'
  /** repoA has this many more open PRs of mine, after its usual four. */
  moreOpen?: number
  /** In repoA, this many PRs were merged after the one of feat/squashed. */
  mergedSince?: number
  /** gh lists pull requests, and cannot say which account it is signed in to. */
  whoFails?: boolean
  /** No variable names the home folder. */
  homeless?: boolean
  /** The code folder cannot be read. */
  listFails?: boolean
  quiet?: boolean
  /** The addresses `git log` prints for a branch's own commits: mine when left out. */
  authors?: string
  /**
   * The folders under each folder, by its path, for the tests that look deeper than one
   * level; a folder it does not name cannot be read.
   */
  tree?: Record<string, string[]>
  /** With `tree`, the folders that are repositories. */
  gitDirs?: string[]
  /** What the store the sessions share holds at the start; null when the test answers it itself. */
  store?: Record<string, unknown> | null
  ghCalls: string[]
  /** The git commands run, as `<repo>:<subcommand>`. */
  gitCalls: string[]
  /** The links handed to the system, and the commands they were handed to. */
  opened: string[]
  openedWith: string[]
  /** The app's own program as it was started, each time: its path, then what it was given. */
  appRuns: string[][]
  /** Where the program of the session is, for who looks for it among the processes. */
  program?: string
  /** How many times it was looked for. */
  programCalls: number
  /** The folders listed for repositories, slashes forward. */
  listed: string[]
  /** Every `.git` looked for, slashes forward. */
  probed: string[]
  /** What the account was asked for with, each time: 'none' when in no folder. */
  accountInit: string[]
  /** The folders git and gh ran in, slashes forward. */
  ranIn: Set<string>
  /** How many times the list of sessions was asked for. */
  sessionCalls: number
  /** What the app says of the session the mod runs in; a call for it fails when left out. */
  self?: Record<string, unknown>
  /** What each call for one session asked for. */
  selfCalls: string[]
  /** The app's windows, as get_window_layout spells them; a call for them fails when left out. */
  layout?: unknown
  /** How many times the windows were asked for. */
  layoutCalls: number
  /** What the app answers when asked to open a session in a pane: it does, when left out. */
  split?: 'refused' | 'fails'
  /** What each call to open a session in a pane asked for. */
  splits: unknown[]
  /** The toasts shown. */
  toasts: string[]
}

/**
 * A path as the tests write it, whatever the system the tests run on made of it: the
 * engine hands paths over in the platform's spelling, and reads another platform's
 * absolute path as a relative one.
 */
function spelled(host: Host, path: string) {
  const p = path.replace(/\\/g, '/')
  if ((host.system ?? 'windows') === 'windows') {
    // Linux and macOS put the working folder before `C:/…`.
    const drive = p.search(/[A-Za-z]:\//)
    return drive > 0 ? p.slice(drive) : p
  }
  // Windows puts the working folder's drive before `/home/…`.
  return p.replace(/^[A-Za-z]:(?=\/)/, '')
}

const dir = (name: string) => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })

type Pr = { number: number; headRefName: string; title: string; author?: { login: string; is_bot: boolean } }

const ME = { login: 'me', is_bot: false }

/** repoA's pull requests in a state, the most recent first, as gh lists them. */
function prsOfA(host: Host, state: string): Pr[] {
  if (state === 'merged') {
    const since = Array.from({ length: host.mergedSince ?? 0 }, (_, i) => ({ number: 900 - i, headRefName: `old/${i}`, title: `Old ${i}`, author: ME }))
    return [...since, { number: 11, headRefName: 'feat/squashed', title: 'Squashed', author: ME }]
  }
  if (host.quiet) return []
  const more = Array.from({ length: host.moreOpen ?? 0 }, (_, i) => ({ number: 100 + i, headRefName: `more/${i}`, title: `More ${i}`, author: ME }))
  return [
    { number: 12, headRefName: 'feat/open', title: 'Open work', author: ME },
    { number: 13, headRefName: 'bump', title: 'Bump', author: { login: 'app/dependabot', is_bot: true } },
    // A collaborator's PR, on a branch I have locally with a commit of mine.
    { number: 14, headRefName: 'feat/theirs', title: 'Their work', author: { login: 'other', is_bot: false } },
    { number: 15, headRefName: 'orphan', title: 'Orphan' },
    ...more,
  ]
}

/**
 * What `gh pr list` answers, as gh does: the fields `--json` names, of thirty pull
 * requests at most when `--limit` does not say; a table that is no JSON when `--json` is
 * left out; a failure for a command, a flag or a field it does not know.
 */
function ghPrList(argv: readonly string[], prs: readonly Pr[]) {
  if (argv[1] !== 'pr' || argv[2] !== 'list') return ran('', 1)
  const flags = new Map<string, string>()
  for (let i = 3; i < argv.length; i += 2) {
    const flag = argv[i] ?? ''
    const value = argv[i + 1] ?? ''
    if (!['--state', '--limit', '--json'].includes(flag) || value === '') return ran('', 1)
    flags.set(flag, value)
  }
  const limit = Number(flags.get('--limit') ?? 30)
  if (!Number.isInteger(limit) || limit < 1) return ran('', 1)
  const listed = prs.slice(0, limit)
  const json = flags.get('--json')
  if (json === undefined) return ran(listed.map(pr => `${pr.number}\t${pr.title}\t${pr.headRefName}`).join('\n'))
  const fields = json.split(',')
  if (fields.some(field => !['number', 'headRefName', 'title', 'author'].includes(field))) return ran('', 1)
  return ran(JSON.stringify(listed.map(pr => Object.fromEntries(fields.filter(f => f in pr).map(f => [f, pr[f as keyof Pr]])))))
}

type Head = readonly [name: string, ahead: number, behind: number]

/**
 * What `git for-each-ref` prints, as git does: every ref when no pattern is given, the
 * remote's too, each in the format asked for, or in git's own when none is; a failure
 * when the format measures against a commit that is not there.
 */
function forEachRef(argv: readonly string[], heads: readonly Head[], base: string) {
  const format = argv.find(arg => arg.startsWith('--format='))?.slice('--format='.length)
  const patterns = argv.slice(2).filter(arg => !arg.startsWith('--'))
  const refs = [
    ...heads.map(([name, ahead, behind]) => ({ full: `refs/heads/${name}`, short: name, ahead, behind })),
    { full: `refs/remotes/${base}`, short: base, ahead: 0, behind: 0 },
    { full: 'refs/remotes/origin/elsewhere', short: 'origin/elsewhere', ahead: 5, behind: 0 },
  ]
  const against = format === undefined ? null : /%\(ahead-behind:([^)]*)\)/.exec(format)
  if (against && against[1] !== base) return ran('', 128)
  const listed = patterns.length === 0 ? refs : refs.filter(ref => patterns.some(p => p !== '' && ref.full.startsWith(p)))
  const line = (ref: (typeof refs)[number]) =>
    format === undefined
      ? `0000000 commit\t${ref.full}`
      : format.replace('%(refname:short)', ref.short).replace(/%\(ahead-behind:[^)]*\)/, `${ref.ahead} ${ref.behind}`)
  return ran(listed.map(ref => `${line(ref)}\n`).join(''))
}

const HEADS: Record<'A' | 'B', readonly Head[]> = {
  A: [
    ['main', 0, 0],
    ['feat/open', 2, 0],
    ['feat/squashed', 1, 3],
    ['feat/done', 0, 4],
    ['feat/theirs', 1, 0],
  ],
  B: [
    ['master', 1, 0],
    ['wip', 3, 0],
  ],
}

function fakeHost(on: Parameters<TestBody>[1], host: Host) {
  const system = host.system ?? 'windows'
  const usual: Record<string, string> =
    system === 'windows' ? { USERPROFILE: HOMES.windows, OS: 'Windows_NT' } : { HOME: HOMES[system] }
  mock.env(on, host.env ?? (host.homeless ? {} : usual))
  on('fs.list', (_, e) => {
    const path = spelled(host, e.path)
    host.listed.push(path)
    if (host.listFails) return { deny: 'no such folder' }
    if (host.tree) {
      const folders = host.tree[path]
      return folders ? { value: folders.map(dir) } : { deny: 'no such folder' }
    }
    return {
      value: [dir('repoA'), dir('repoB'), dir('plain'), { name: 'notes.txt', kind: 'file', size: 1, mtimeMs: 0, isLink: false }],
    }
  })
  on('fs.exists', (_, e) => {
    const path = spelled(host, e.path)
    host.probed.push(path)
    if (host.gitDirs) return { value: path.endsWith('/.git') && host.gitDirs.includes(path.slice(0, -'/.git'.length)) }
    return { value: /repo[AB]\/\.git$/.test(path) }
  })
  on('process.run', (_, e) => {
    const cwd = spelled(host, e.init?.cwd ?? '')
    const repo = cwd.endsWith('repoA') ? 'A' : 'B'
    const [cmd, sub] = e.argv
    if (cmd === 'uname') {
      // Windows has no uname: the command cannot be started there.
      if (system === 'windows') return { deny: 'uname is no command of this system' }
      return ran(system === 'mac' ? 'Darwin\n' : 'Linux\n')
    }
    if (cmd === 'explorer.exe' || cmd === 'open' || cmd === 'xdg-open') {
      host.openedWith.push(cmd)
      host.opened.push(e.argv[1] ?? '')
      return ran('', 1)
    }
    if (cmd === 'powershell.exe') {
      if (system !== 'windows') return { deny: 'powershell.exe is no command of this system' }
      host.programCalls += 1
      // PowerShell prints what it is asked for, and ends the line as Windows does.
      const isAsked = (e.argv[e.argv.indexOf('-Command') + 1] ?? '').includes('Win32_Process')
      return isAsked && host.program !== undefined ? ran(`${host.program}\r\n`) : ran('')
    }
    if (cmd?.endsWith('claude-desktop.exe')) {
      host.appRuns.push([...e.argv])
      return ran('')
    }
    if (cmd === 'gh' && host.ghMissing) return { deny: 'gh is not installed' }
    // The account is the same in every repository: asked outside them all.
    if (cmd === 'gh' && sub === 'api') {
      host.ghCalls.push('user')
      host.accountInit.push(e.init === undefined ? 'none' : JSON.stringify(e.init))
      const isAsked = e.argv.join(' ') === 'gh api user --jq .login'
      return isAsked && !host.ghFails && !host.whoFails ? ran('me\n') : ran('', 1)
    }
    host.ranIn.add(cwd)
    if (cmd === 'git') host.gitCalls.push(`${repo}:${sub}`)
    if (cmd === 'git' && sub === 'symbolic-ref') {
      return ran(repo === 'A' ? 'origin/main\n' : 'origin/master\n')
    }
    if (cmd === 'git' && sub === 'branch') {
      return ran(repo === 'A' ? 'main\n' : 'wip\n')
    }
    if (cmd === 'git' && sub === 'for-each-ref') {
      if (host.refsFailIn === repo) return ran('', 128)
      // A quiet repository has its default branch alone, with nothing of its own.
      const heads = host.quiet ? HEADS[repo].slice(0, 1).map(([name]): Head => [name, 0, 0]) : HEADS[repo]
      return forEachRef(e.argv, heads, repo === 'A' ? 'origin/main' : 'origin/master')
    }
    // The one name the mod reads with `git config <name>` is set; no other is.
    if (cmd === 'git' && sub === 'config') return e.argv[2] === 'user.email' ? ran('me@example.com\n') : ran('', 1)
    if (cmd === 'git' && sub === 'log') return ran(host.authors ?? 'me@example.com\n')
    if (cmd === 'gh') {
      const state = e.argv[e.argv.indexOf('--state') + 1] ?? ''
      host.ghCalls.push(`${repo}:${state}`)
      if (host.ghFails || host.ghFailsIn === repo) return ran('', 1)
      if (state !== 'open' && state !== 'merged') return ran('', 1)
      return ghPrList(e.argv, repo === 'A' ? prsOfA(host, state) : [])
    }
    return ran('', 1)
  })
}

type Found = { key?: string; props: Record<string, unknown>; text: string }
type Ui = {
  findAll: (q: { type: string; in?: string }) => Promise<Found[]>
  pointer: (e: { type: 'move' | 'leave'; x: number; y: number }) => Promise<unknown>
}

// The pill is drawn by the Client keyed "pill": a search names it to look inside.
const Q = { type: 'Text', in: 'pill' } as const

const tick = () =>
  new Promise(r => (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }).setTimeout(() => r(null), 10))

// The pill draws its blanks as U+2800 (see the test on drawn cells): read them as spaces.
const plain = (text: string) => text.replace(/⠀/g, ' ')

type Drawn = { type: string; props: Record<string, unknown>; children: unknown[] }

/** The Texts drawn inside an element, in order. */
function textsIn(of: unknown): Drawn[] {
  if (typeof of !== 'object' || of === null) return []
  const el = of as Drawn
  return el.type === 'Text' ? [el] : (el.children ?? []).flatMap(textsIn)
}

/** What an element reads, the Texts inside a Text included. */
const wordsOf = (of: unknown): string =>
  typeof of === 'object' && of !== null ? ((of as Drawn).children ?? []).map(wordsOf).join('') : String(of ?? '')

/** What a line of the list reads: its Texts, a space between two. */
const lineOf = (box: unknown) => textsIn(box).map(wordsOf).join(' ')

/** The rows of the open list, each a box of its own: title, arrows, headings and lines. */
async function listRows(ui: Ui) {
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  return boxes.filter(b => /^(title|arrow|heading|line)-/.test(b.key ?? ''))
}

/** The pill's words: the open list's title and lines, then the counters. */
async function shown(ui: Ui) {
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  const items = boxes.filter(b => b.key?.startsWith('counter-'))
  return [...(await listRows(ui)).map(lineOf), ...items.map(b => plain(b.text))]
}

/** Waits until the drawing holds `want` texts (or a second has passed), then answers them. */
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

/** Waits until the drawing reads `want` (or a second has passed), then answers what it reads. */
async function settled(ui: Ui, want: string[]) {
  for (let i = 0; i < 100; i++) {
    if (JSON.stringify(await shown(ui)) === JSON.stringify(want)) break
    await tick()
  }
  return shown(ui)
}

/**
 * What the hover list of the nth counter reads, title first, in a pill that draws
 * `counters`: any open list is closed first, so the counters start at cell 0 of row 0.
 */
async function listOf(ui: Ui, counters: string[], n: number, lines: number) {
  await ui.pointer({ type: 'leave', x: 0, y: 0 })
  await settled(ui, counters)
  const x = counters.slice(0, n).reduce((cells, text) => cells + [...text].length + 1, 0)
  await ui.pointer({ type: 'move', x, y: 0 })
  return (await texts(ui, counters.length + 1 + lines)).slice(0, -counters.length)
}

/** The counters as drawn, each with the color and dimness that all its parts share. */
async function counters(ui: Ui) {
  const boxes = (await ui.findAll({ type: 'Box', in: 'pill' })).filter(b => b.key?.startsWith('counter-'))
  return boxes.map(b => {
    const styles = textsIn(b).map(t => JSON.stringify([t.props.color, t.props.dimColor]))
    expect(new Set(styles).size).toBe(1)
    const [color, dimColor] = JSON.parse(styles[0] ?? '[]') as [string, boolean]
    return { text: plain(b.text), color, dimColor }
  })
}

/** The counters as drawn, each with its color. */
async function colored(ui: Ui, want: number) {
  await texts(ui, want)
  return (await counters(ui)).map(c => [c.text, c.color])
}

async function start($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], rows: unknown, host: Host) {
  on('mcp.call', (_, e) => {
    if (e.tool === 'get_session') {
      host.selfCalls.push(JSON.stringify(e.args))
      return host.self ? answer(host.self)() : { value: { content: [], isError: true } }
    }
    if (e.server === 'ccd_window' && e.tool === 'get_window_layout') {
      host.layoutCalls += 1
      return host.layout ? answer(host.layout)() : { value: { content: [], isError: true } }
    }
    if (e.server === 'ccd_window' && e.tool === 'open_session_in') {
      host.splits.push(e.args)
      if (host.split === 'fails') return { deny: 'no such server' }
      return { value: { content: [{ type: 'text', text: 'Opened, or not.' }], isError: host.split === 'refused' } }
    }
    // The app lists 20 sessions unless asked for more.
    if (e.tool !== 'list_sessions' || e.args.limit !== 200) return { value: { content: [], isError: true } }
    host.sessionCalls += 1
    return answer(rows)()
  })
  on('ui.toast', (_, e) => {
    host.toasts.push(e.text)
    return { value: undefined }
  })
  const clock = mock.clock(on, { now: NOW })
  if (host.store !== null) mock.store(on, host.store)
  fakeHost(on, host)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return clock
}

const newHost = (more: Partial<Host> = {}): Host => ({
  ghCalls: [],
  gitCalls: [],
  opened: [],
  openedWith: [],
  appRuns: [],
  programCalls: 0,
  listed: [],
  probed: [],
  accountInit: [],
  ranIn: new Set(),
  sessionCalls: 0,
  selfCalls: [],
  layoutCalls: 0,
  splits: [],
  toasts: [],
  ...more,
})

/** What a scan that started at `startedAt` left in the store, made with the settings of `options`. */
const left = (result: unknown, startedAt: number, options: PluginOptions = {}) => ({
  'scan-started': startedAt,
  'scan-result': result,
  'scan-settings': scanSignature(settingsFrom(options)),
})

test('a branch counts when it has its own commits and no merged PR', () => {
  const refs = 'main 0 0\nfeat/open 2 0\nfeat/squashed 1 3\nfeat/done 0 4\nfeat/closed 1 0\n'
  expect(unmergedBranches(refs, ['feat/squashed'], 'main')).toEqual(['feat/open', 'feat/closed'])
})

test('the default branch never counts, even with unpushed commits', () => {
  expect(unmergedBranches('master 2 0\n', [], 'master')).toEqual([])
})

test("a branch whose own commits are all someone else's is not counted", () => {
  // `git log --format=%ae <base>..<branch>`: a collaborator's branch checked out locally.
  expect(isOwnBranch('other@users.noreply.github.com\nother@users.noreply.github.com\n', ['me@example.com'])).toBe(false)
})

test('a branch with at least one commit of mine is counted, whatever the case of the address', () => {
  expect(isOwnBranch('other@example.com\nMe@Example.com\n', ['me@example.com'])).toBe(true)
  expect(isOwnBranch('other@example.com\nme@example.com\n', [' Me@Example.com\n'])).toBe(true)
  // Lines that end as Windows ends them, or come padded.
  expect(isOwnBranch('other@example.com\r\n me@example.com \r\n', ['me@example.com'])).toBe(true)
})

test('with no address of mine configured, no branch is hidden', () => {
  expect(isOwnBranch('other@example.com\n', [''])).toBe(true)
  expect(isOwnBranch('other@example.com\n', [])).toBe(true)
  expect(isOwnBranch('other@example.com\n', ['', ' \n'])).toBe(true)
})

test('a commit under any of my addresses makes the branch mine', () => {
  const mine = ['me@example.com', '12+me@users.noreply.github.com']
  expect(isOwnBranch('other@example.com\n12+me@users.noreply.github.com\n', mine)).toBe(true)
  expect(isOwnBranch('other@example.com\n', mine)).toBe(false)
  // The repository has no address of its own: the others still tell mine from theirs.
  expect(isOwnBranch('other@example.com\n', ['', 'me@example.com'])).toBe(false)
  // A commit with no address is nobody's.
  expect(isOwnBranch('\n', ['me@example.com'])).toBe(false)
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
    expect(await texts(ui, 5)).toEqual(['● 3', '● 2', '● 4', '⋎ 1', '↑ 1'])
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

/** Starts a session whose list of sessions cannot be read. */
async function startBlind($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) {
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  mock.clock(on, { now: NOW })
  mock.store(on)
  fakeHost(on, newHost({ quiet: true }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

test('a failed session call shows a question mark', async ($, on) => {
  await startBlind($, on)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['● ?'])
  await ui.unmount()
})

test('a failed session call shows a question mark, even when it holds a list', async ($, on) => {
  on('mcp.call', () => ({ value: { ...answer([{ state: 'unread' }])().value, isError: true } }))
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
  expect(await texts(ui, 1)).toEqual(['⋎ ?'])
  await ui.unmount()
})

test("an account gh cannot name shows a question mark, not everyone's PRs", async ($, on) => {
  await start($, on, [{ state: 'idle' }], newHost({ whoFails: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⋎ ?'])
  await ui.unmount()
})

test('hovering the purple counter lists the branches without a PR and their sessions', async ($, on) => {
  await start($, on, LINKED, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // The pill reads "⋎ 1 ↑ 1": the purple counter takes cells 0 to 2 of row 0.
  expect(await texts(ui, 2)).toEqual(['⋎ 1', '↑ 1'])
  await ui.pointer({ type: 'move', x: 1, y: 0 })

  // The session in repoB's own folder (s2) is not tied: only the worktree on wip is.
  expect(await texts(ui, 4)).toEqual([
    'Branches with no PR, not on the default branch',
    'repoB wip · Wip worktree',
    '⋎ 1',
    '↑ 1',
  ])

  // Leaving the pill takes the list away.
  await ui.pointer({ type: 'leave', x: 0, y: 0 })
  await until(() => false)
  expect((await shown(ui))).toEqual(['⋎ 1', '↑ 1'])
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
  // On Windows the link is handed to the shell, which asks nothing of any other system.
  expect(host.openedWith).toEqual(['explorer.exe'])
  await ui.unmount()
})

test("hovering the green counter lists my open PRs, not a collaborator's or a bot's", async ($, on) => {
  await start($, on, LINKED, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  // "↑ 1" takes cells 4 to 6 of "⋎ 1 ↑ 1".
  await ui.pointer({ type: 'move', x: 5, y: 0 })

  // Of repoA's four open PRs only #12 is the signed-in account's.
  // s4, repoB's worktree on a branch named like the PR's, is not tied to repoA's PR.
  expect(await texts(ui, 4)).toEqual(['Open PRs, not merged yet', 'repoA #12 · Work on open', '⋎ 1', '↑ 1'])
  await ui.unmount()
})

test('a session is tied to an open PR by its number alone', async ($, on) => {
  await start($, on, [...LINKED, BY_NUMBER], newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.pointer({ type: 'move', x: 5, y: 0 })

  expect(await texts(ui, 5)).toEqual([
    'Open PRs, not merged yet',
    'repoA #12 · Work on open',
    'repoA #12 · PR follow-up',
    '⋎ 1',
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

test('a session whose link is not the app\'s own is not opened', async ($, on) => {
  const host = newHost()
  const rows = [
    { ...LINKED[0], link: 'https://example.com/claude://claude.ai/epitaxy/local_s1' },
    { ...LINKED[4], link: '' },
  ]
  await start($, on, rows, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.post({ open: 'local_s1' })
  await ui.post({ open: 'local_s6' })
  for (let i = 0; i < 20; i++) await tick()
  expect(host.opened).toEqual([])
  await ui.unmount()
})

test('a value stored by an earlier version still draws', async ($, on) => {
  mock.env(on, { USERPROFILE: HOME })
  // What the previous version left in $.state survives the reload: no working count,
  // no session rows, branches with neither split names nor open PRs.
  // Nothing else was written.
  const stored: Record<string, unknown> = {
    counts: { needsInput: 1, unread: 0, error: null },
    branches: { count: 1, names: ['repoA/x'], error: null },
  }
  on('state.get', (_, e) => ({ value: { value: stored[e.key], version: e.key in stored ? 1 : 0 } }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 2)).toEqual(['● 1', '⋎ 1'])
  await ui.unmount()
})

test('what 0.10 stored is still tied to its sessions: a repository named, with no path', async ($, on) => {
  mock.env(on, { USERPROFILE: HOME })
  // 0.10.2 scanned one code folder, one level deep, and named a repository by its folder.
  const stored: Record<string, unknown> = {
    counts: {
      needsInput: 0,
      unread: 0,
      working: 0,
      rows: LINKED.map(row => ({
        id: row.sessionId,
        title: row.title,
        cwd: row.cwd,
        branch: row.branch ?? '',
        prNumber: row.prNumber ?? 0,
        state: row.state,
        link: row.link,
      })),
      error: null,
    },
    branches: {
      count: 1,
      names: ['repoB/wip'],
      items: [{ repo: 'repoB', name: 'wip' }],
      openPrs: [{ repo: 'repoA', number: 12, head: 'feat/open', title: 'Open work' }],
      failedRepos: [],
      error: null,
    },
  }
  on('state.get', (_, e) => ({ value: { value: stored[e.key], version: e.key in stored ? 1 : 0 } }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['⋎ 1', '↑ 1']
  expect(await listOf(ui, pill, 0, 1)).toEqual(['Branches with no PR, not on the default branch', 'repoB wip · Wip worktree'])
  expect(await listOf(ui, pill, 1, 1)).toEqual(['Open PRs, not merged yet', 'repoA #12 · Work on open'])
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
    'Waiting for an answer',
    'repoA Ask first',
    'Ask second',
    '● 2',
    '● 1',
    '● 1',
  ])
  // The list grows up and left from the pill, which stays put on screen: with yellow's list
  // open (23 cells wide: its title and padding) the 11-cell pill starts at cell 12 of row 3.
  await ui.pointer({ type: 'move', x: 12 + 5, y: 3 })
  expect(await texts(ui, 5)).toEqual(['Finished, not read yet', 'repoB Done', '● 2', '● 1', '● 1'])
  // Blue's list is 24 cells wide, one line long: the pill starts at cell 13 of row 2.
  await ui.pointer({ type: 'move', x: 13 + 9, y: 2 })
  expect(await texts(ui, 5)).toEqual(['At work', 'repoA Busy', '● 2', '● 1', '● 1'])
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

// The app answers the pointer in cells of one digit's width. Symbols such as "⎇" and U+2800 are drawn
// wider than that (seen in the app, 2027-01-01: 12 cells drawn 14 wide), so a row laid out
// by its glyphs puts its leftmost counter outside the cells the model gives it.
test('every part of the row is as wide as the model says, however wide its glyphs are', async ($, on) => {
  await start($, on, DOTTED, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['● 2', '● 1', '● 1', '⋎ 1', '↑ 1']
  expect(await settled(ui, pill)).toEqual(pill)
  const all = await ui.findAll({ type: 'Box', in: 'pill' })
  const parts = all.filter(b => b.props.width !== undefined)
  const counter = (symbol: string, count: string) => [[`${symbol}⠀`, 2, 0], [count, 1, 0]]
  const gap = ['⠀', 1, 0]
  expect(parts.map(b => [b.text, b.props.width, b.props.flexShrink])).toEqual([
    ...counter('●', '2'), gap, ...counter('●', '1'), gap, ...counter('●', '1'), gap, ...counter('⋎', '1'), gap, ...counter('↑', '1'),
  ])
  // In a symbol's two cells the blank is cut, never the symbol.
  const symbols = all.filter(b => b.text === '⋎' && b.key === undefined)
  expect(symbols.map(b => b.props.flexShrink)).toEqual([0])
  const wraps = (await ui.findAll(Q)).map(t => [t.text, t.props.wrap])
  expect(wraps.slice(-3)).toEqual([['↑', undefined], ['⠀', 'clip'], ['1', undefined]])
  // Nothing is drawn outside those parts: the pill's outermost box reads the same.
  expect(all[0]?.text).toBe(parts.map(b => b.text).join(''))
  // No counter gives way either, in a pane too narrow for the row.
  expect(all.filter(b => b.key?.startsWith('counter-')).map(b => b.props.flexShrink)).toEqual([0, 0, 0, 0, 0])
  await ui.unmount()
})

test('the counter whose list is open is underlined, and it alone', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const lines = async () => {
    const boxes = (await ui.findAll({ type: 'Box', in: 'pill' })).filter(b => b.key?.startsWith('counter-'))
    return boxes.map(b => textsIn(b).map(t => t.props.underline))
  }
  await texts(ui, 3)
  const off = [false, false, false]
  expect(await lines()).toEqual([off, off, off])
  await ui.pointer({ type: 'move', x: 5, y: 0 })
  await texts(ui, 5)
  expect(await lines()).toEqual([off, [true, true, true], off])
  await ui.unmount()
})

test('the open list is as wide as the model says, and cuts a label drawn wider', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  await texts(ui, 6)
  const list = (await ui.findAll({ type: 'Box', in: 'pill' })).find(b => b.key === 'list')
  // "Waiting for an answer", its widest line, and a cell of padding each side.
  expect(list?.props.width).toBe(21 + 2)
  const wraps = (await listRows(ui)).flatMap(textsIn).map(t => [wordsOf(t), t.props.wrap])
  expect(wraps).toEqual(['Waiting for an answer', 'repoA', 'Ask first', 'Ask second'].map(text => [text, 'truncate-end']))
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
  expect((await shown(ui))[0]).toBe('Waiting for an answer')
  await ui.pointer({ type: 'move', x: 12 + 4, y: 3 })
  expect(await texts(ui, 5)).toEqual(['Finished, not read yet', 'repoB Done', '● 2', '● 1', '● 1'])
  await ui.unmount()
})

/** The boxes of the pill drawn on `color`: their texts. */
async function drawnOn(ui: Ui, color: string) {
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  return boxes.filter(b => b.props.backgroundColor === color).map(lineOf)
}

test('the line of the list under the pointer is highlighted, and it alone', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  await texts(ui, 6)
  expect(await drawnOn(ui, '#80808044')).toEqual([])

  // Rows 1 and 2 are yellow's two lines, under its title.
  await ui.pointer({ type: 'move', x: 1, y: 2 })
  for (let i = 0; i < 5; i++) await tick()
  expect(await drawnOn(ui, '#80808044')).toEqual(['Ask second'])
  await ui.pointer({ type: 'move', x: 1, y: 1 })
  for (let i = 0; i < 5; i++) await tick()
  expect(await drawnOn(ui, '#80808044')).toEqual(['repoA Ask first'])

  // Back on the pill (row 3, from cell 12), the list stays and no line is lit.
  await ui.pointer({ type: 'move', x: 12 + 1, y: 3 })
  for (let i = 0; i < 5; i++) await tick()
  expect((await shown(ui))[0]).toBe('Waiting for an answer')
  expect(await drawnOn(ui, '#80808044')).toEqual([])
  await ui.unmount()
})

/** Thirty sessions that wait: more than the 14 rows of CELL can list. */
const MANY = Array.from({ length: 30 }, (_, i) => ({
  sessionId: `local_m${i}`,
  title: `Ask ${i}`,
  cwd: 'C:\\elsewhere',
  state: 'needs_input',
  link: `claude://claude.ai/epitaxy/local_m${i}`,
}))
/** Lines `from` to `to` of their list, the last one left out. */
const asks = (from: number, to: number) => MANY.slice(from, to).map(row => row.title)
/** What the pill reads with that list open and `top` lines scrolled away: ten lines between two arrows. */
const windowFrom = (top: number) => [
  'Waiting for an answer',
  top > 0 ? `▲ ${top}` : '▲',
  ...asks(top, top + 10),
  top < 20 ? `▼ ${20 - top}` : '▼',
  '● 30',
]
// That list is 25 cells wide: its title, a cell of padding each side, and the two cells of its
// bar. Its lines take rows 2 to 11, and the pill cells 21 to 24 of row 13.
const UP = { x: 3, y: 1 }
const DOWN = { x: 3, y: 12 }
const BAR_X = 24
const LEFT = { button: 'left' } as const

const roomFor = (floatRows: number) => ({ ...CELL, props: { ...CELL.props, floatRows } })

/** A pill of thirty waiting sessions, its list open. */
async function long($: Dollar, on: On, host = newHost({ quiet: true }), cell: typeof CELL | ReturnType<typeof roomFor> = CELL) {
  await start($, on, MANY, host)
  const ui = await $.ui.mount({ ...cell, surface: 'desktop' })
  await texts(ui, 1)
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  return ui
}

/** The rows lit under the pointer; the track of the bar, drawn on the same color, holds no text. */
const lit = async (ui: Ui) => (await drawnOn(ui, '#80808044')).filter(text => text !== '')

/** The bar of the open list: its track, and the thumb in it. */
async function bar(ui: Ui) {
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  const at = boxes.findIndex(b => b.key === 'bar')
  return at < 0 ? null : { track: boxes[at]!.props, thumb: boxes[at + 1]!.props }
}

test('a list longer than the room above the prompt shows what fits, and how much is left', async ($, on) => {
  const ui = await long($, on)
  expect(await shown(ui)).toEqual(windowFrom(0))
  // The title, two arrows, ten lines and the pill: the 14 rows there are, and not one more.
  expect(windowFrom(0).length).toBe(CELL.props.floatRows)
  await ui.unmount()
})

test('a list that just fits is drawn whole, with no arrow and no bar', async ($, on) => {
  const ui = await long($, on, newHost({ quiet: true }), roomFor(32))
  expect(await shown(ui)).toEqual(['Waiting for an answer', ...asks(0, 30), '● 30'])
  expect(await bar(ui)).toBe(null)
  const list = (await ui.findAll({ type: 'Box', in: 'pill' })).find(b => b.key === 'list')
  expect(list?.props.width).toBe(21 + 2)
  await ui.unmount()
})

test('a list one row too long is cut', async ($, on) => {
  const ui = await long($, on, newHost({ quiet: true }), roomFor(31.9))
  expect(await shown(ui)).toEqual(['Waiting for an answer', '▲', ...asks(0, 27), '▼ 3', '● 30'])
  await ui.unmount()
})

test('with next to no room, the list still shows a line, and its bar can be pulled', async ($, on) => {
  const ui = await long($, on, newHost({ quiet: true }), roomFor(2))
  expect(await shown(ui)).toEqual(['Waiting for an answer', '▲', 'Ask 0', '▼ 29', '● 30'])
  // The thumb fills its one row: there is nowhere to pull it.
  await ui.pointer({ type: 'down', x: BAR_X, y: 2, ...LEFT })
  await ui.pointer({ type: 'move', x: BAR_X, y: 9, ...LEFT })
  expect((await shown(ui))[2]).toBe('Ask 0')
  await ui.unmount()
})

test('a list does not scroll while the pointer rests on an arrow', async ($, on) => {
  const ui = await long($, on)
  for (const arrow of [DOWN, UP]) {
    await ui.pointer({ type: 'move', ...arrow })
    await ui.advance(5_000)
    expect(await shown(ui)).toEqual(windowFrom(0))
  }
  await ui.unmount()
})

test('a click on an arrow moves the list by a page, to its end and no further, and opens nothing', async ($, on) => {
  const host = newHost({ quiet: true })
  const ui = await long($, on, host, roomFor(16))
  // Sixteen rows hold twelve lines: two pages do not fall on the end.
  const first = async () => (await shown(ui)).slice(1, 3)
  for (const want of [['▲ 12', 'Ask 12'], ['▲ 18', 'Ask 18'], ['▲ 18', 'Ask 18']]) {
    await ui.pointer({ type: 'down', x: 3, y: 14, ...LEFT })
    await ui.pointer({ type: 'up', x: 3, y: 14, ...LEFT })
    expect(await first()).toEqual(want)
  }
  for (const want of [['▲ 6', 'Ask 6'], ['▲', 'Ask 0'], ['▲', 'Ask 0']]) {
    await ui.pointer({ type: 'down', ...UP, ...LEFT })
    expect(await first()).toEqual(want)
  }
  await ui.pointer({ type: 'down', x: 3, y: 14, button: 'right' })
  expect(await first()).toEqual(['▲', 'Ask 0'])
  expect(host.opened).toEqual([])
  await ui.unmount()
})

test('in a scrolled list, the line under the pointer is the one lit and the one opened', async ($, on) => {
  const host = newHost({ quiet: true })
  const ui = await long($, on, host)
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  // The first line, the last one, and the last cell before the bar.
  for (const [x, y, n] of [[3, 2, 10], [3, 11, 19], [22, 5, 13]] as const) {
    await ui.pointer({ type: 'move', x, y })
    expect(await lit(ui)).toEqual([`Ask ${n}`])
    const before = host.opened.length
    await ui.pointer({ type: 'down', x, y, ...LEFT })
    await until(() => host.opened.length > before)
    expect(host.opened.slice(before)).toEqual([`claude://claude.ai/epitaxy/local_m${n}`])
    expect(await shown(ui)).toEqual(windowFrom(10))
  }
  await ui.unmount()
})

test('an arrow is lit under the pointer while it leads somewhere, and dim when it does not', async ($, on) => {
  const ui = await long($, on)
  const dim = async () =>
    (await listRows(ui)).filter(b => b.key?.startsWith('arrow-')).flatMap(textsIn).map(t => t.props.dimColor)
  expect(await dim()).toEqual([true, false])
  await ui.pointer({ type: 'move', ...UP })
  expect(await lit(ui)).toEqual([])
  await ui.pointer({ type: 'move', ...DOWN })
  expect(await lit(ui)).toEqual(['▼ 20'])
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  expect(await lit(ui)).toEqual(['▼ 10'])
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  expect(await dim()).toEqual([false, true])
  expect(await lit(ui)).toEqual([])
  await ui.unmount()
})

test('a list opened again starts at its top', async ($, on) => {
  const ui = await long($, on)
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  await ui.pointer({ type: 'leave', x: 0, y: 0 })
  expect(await shown(ui)).toEqual(['● 30'])
  await ui.pointer({ type: 'move', x: 1, y: 0 })
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.unmount()
})

test('going back to the counter of a scrolled list leaves it where it is', async ($, on) => {
  const ui = await long($, on)
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  await ui.pointer({ type: 'move', x: 22, y: 13 })
  expect(await shown(ui)).toEqual(windowFrom(10))
  expect(await lit(ui)).toEqual([])
  await ui.unmount()
})

test('the bar of a cut list says how much of it shows, and where', async ($, on) => {
  const ui = await long($, on)
  // Ten lines of thirty: a thumb of three rows, in a track beside the lines alone.
  expect(await bar(ui)).toMatchObject({
    track: { width: 2, height: 10, flexShrink: 0, backgroundColor: '#80808044' },
    thumb: { position: 'absolute', top: 0, left: 0, width: 2, height: 3, backgroundColor: 'inactive' },
  })
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  expect(boxes.find(b => b.key === 'list')?.props.width).toBe(25)
  // The lines leave the bar its room.
  expect(boxes[boxes.findIndex(b => b.key === 'lines')]?.props).toMatchObject({ width: 23, flexShrink: 0 })
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  expect((await bar(ui))?.thumb.top).toBe(3.5)
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  expect((await bar(ui))?.thumb.top).toBe(7)
  await ui.unmount()
})

test('the bar held by its thumb scrolls the list, past its edges too, until it is let go', async ($, on) => {
  const host = newHost({ quiet: true })
  const ui = await long($, on, host)
  const pull = (row: number, x = BAR_X) =>
    ui.pointer({ type: 'move', x, y: Math.floor(row), fine: { x, y: row }, ...LEFT })
  // Taken low on its thumb, the list does not jump.
  await ui.pointer({ type: 'down', x: 23, y: 4, fine: { x: 23.5, y: 4.5 }, ...LEFT })
  expect(await shown(ui)).toEqual(windowFrom(0))
  // The thumb has seven rows to go for twenty lines.
  await pull(8)
  expect(await shown(ui)).toEqual(windowFrom(10))
  await pull(6.25)
  expect(await shown(ui)).toEqual(windowFrom(5))
  // Over the lines, over the pill and off the region, the bar is still held, and no line is lit.
  await pull(8, 3)
  expect(await shown(ui)).toEqual(windowFrom(10))
  expect(await lit(ui)).toEqual([])
  await pull(13, 0)
  expect(await shown(ui)).toEqual(windowFrom(20))
  await pull(99, 99)
  expect(await shown(ui)).toEqual(windowFrom(20))
  await pull(-99, -99)
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.pointer({ type: 'leave', x: 3, y: 5 })
  await ui.pointer({ type: 'enter', x: 3, y: 5 })
  await pull(8)
  expect(await shown(ui)).toEqual(windowFrom(10))

  // Let go over the list, it stays there, and the pointer lights its lines again.
  await ui.pointer({ type: 'up', x: BAR_X, y: 8, ...LEFT })
  await ui.pointer({ type: 'move', x: 3, y: 3 })
  expect(await shown(ui)).toEqual(windowFrom(10))
  expect(await lit(ui)).toEqual(['Ask 11'])
  expect(host.opened).toEqual([])
  await ui.unmount()
})

test('the bar let go outside the pill closes the list, at each of its edges', async ($, on) => {
  const ui = await long($, on)
  for (const [x, y, isOpen] of [
    [0, 0, true], [24, 13, true], [-1, 5, false], [25, 5, false], [5, -1, false], [5, 14, false],
  ] as const) {
    await ui.pointer({ type: 'leave', x: 0, y: 0 })
    await ui.pointer({ type: 'move', x: 1, y: 0 })
    await ui.pointer({ type: 'down', x: BAR_X, y: 3, ...LEFT })
    await ui.pointer({ type: 'up', x, y, ...LEFT })
    expect([x, y, (await shown(ui)).length > 1]).toEqual([x, y, isOpen])
  }
  await ui.unmount()
})

test('the bar is taken by its thumb wherever the thumb is, and nowhere else', async ($, on) => {
  const ui = await long($, on)
  // A page down, the thumb covers rows 5.5 to 8.5: both its ends, its middle, then past them.
  for (const [row, top] of [[5.5, 10], [7, 10], [8.4, 10], [8.5, 14], [5.25, 5]] as const) {
    await ui.pointer({ type: 'leave', x: 0, y: 0 })
    await ui.pointer({ type: 'move', x: 1, y: 0 })
    await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
    await ui.pointer({ type: 'down', x: BAR_X, y: Math.floor(row), fine: { x: BAR_X, y: row }, ...LEFT })
    expect([row, await shown(ui)]).toEqual([row, windowFrom(top)])
    await ui.pointer({ type: 'up', x: BAR_X, y: 5, ...LEFT })
  }
  await ui.unmount()
})

for (const [name, left, want, line] of [
  ['gets short', 3, ['Waiting for an answer', ...asks(0, 3), '● 3', '● 1'], ['Ask 0']],
  ['goes', 0, ['● 1'], []],
] as const) {
  test(`a list that ${name} while its bar is held lets go of it`, async ($, on) => {
    const rows: unknown[] = [...MANY, DOTTED[3]]
    const clock = await start($, on, rows, newHost({ quiet: true }))
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await texts(ui, 2)
    await ui.pointer({ type: 'move', x: 1, y: 0 })
    await ui.pointer({ type: 'down', x: BAR_X, y: 2, ...LEFT })
    rows.splice(left, MANY.length - left)
    await clock.advance(5_000)
    await ui.pointer({ type: 'move', x: BAR_X, y: 3, ...LEFT })
    expect(await shown(ui)).toEqual([...want])
    // The bar no longer held, a move lights a line again.
    await ui.pointer({ type: 'move', x: 3, y: 1, ...LEFT })
    expect(await lit(ui)).toEqual([...line])
    await ui.unmount()
  })
}

test('the title keeps the open list, and the free cells of the pill\'s row close it', async ($, on) => {
  const ui = await long($, on)
  await ui.pointer({ type: 'move', x: 3, y: 0 })
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.pointer({ type: 'down', x: 3, y: 0, ...LEFT })
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.pointer({ type: 'move', x: 20, y: 13 })
  expect(await shown(ui)).toEqual(['● 30'])
  await ui.unmount()
})

test('a line is lit from one edge of its list to the other, and not beside it', async ($, on) => {
  await start($, on, DOTTED, newHost())
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['● 2', '● 1', '● 1', '⋎ 1', '↑ 1']
  await settled(ui, pill)
  // Grey's list is 13 cells wide, right-aligned over a pill of 19.
  await ui.pointer({ type: 'move', x: 9, y: 0 })
  expect((await shown(ui))[1]).toBe('repoA Busy')
  // With a button down, the app reports the pointer past the edges too.
  for (const [x, isLit] of [[5, false], [6, true], [18, true], [19, false], [-1, false]] as const) {
    await ui.pointer({ type: 'move', x, y: 1, button: 'right' })
    expect([x, await lit(ui)]).toEqual([x, isLit ? ['repoA Busy'] : []])
  }
  await ui.unmount()
})

test('a counter with no list is not underlined under the pointer', async ($, on) => {
  await startBlind($, on)
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 1)
  await ui.pointer({ type: 'move', x: 0, y: 0 })
  expect((await ui.findAll(Q)).map(t => t.props.underline)).not.toContain(true)
  await ui.unmount()
})

test('a bar whose release was never heard is let go at the next move', async ($, on) => {
  const ui = await long($, on)
  await ui.pointer({ type: 'down', x: BAR_X, y: 3, ...LEFT })
  await ui.pointer({ type: 'move', x: 3, y: 8 })
  await ui.pointer({ type: 'move', x: 3, y: 9 })
  expect(await shown(ui)).toEqual(windowFrom(0))
  expect(await lit(ui)).toEqual(['Ask 7'])
  await ui.unmount()
})

test('a press on the bar away from its thumb brings the thumb there, held by its middle', async ($, on) => {
  const ui = await long($, on)
  // The thumb covers rows 2 to 4: the row after it is the first one away from it.
  await ui.pointer({ type: 'down', x: BAR_X, y: 5, ...LEFT })
  expect(await shown(ui)).toEqual(windowFrom(6))
  await ui.pointer({ type: 'move', x: BAR_X, y: 7, ...LEFT })
  expect(await shown(ui)).toEqual(windowFrom(11))
  await ui.pointer({ type: 'up', x: BAR_X, y: 7, ...LEFT })
  // Above its thumb too.
  await ui.pointer({ type: 'down', x: BAR_X, y: 2, ...LEFT })
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.pointer({ type: 'up', x: BAR_X, y: 2, ...LEFT })
  await ui.pointer({ type: 'down', x: BAR_X, y: 5, button: 'right' })
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.unmount()
})

test('a bar pulled before the press was drawn is held all the same', async ($, on) => {
  const ui = await long($, on)
  await Promise.all([
    ui.pointer({ type: 'down', x: BAR_X, y: 2, ...LEFT }),
    ui.pointer({ type: 'move', x: BAR_X, y: 3, ...LEFT }),
  ])
  await ui.pointer({ type: 'move', x: BAR_X, y: 9, ...LEFT })
  expect(await shown(ui)).toEqual(windowFrom(20))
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
  const host = newHost({ store: left(SHARED, NOW - 59_999) })
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⋎ 2'])
  expect(host.ghCalls).toEqual([])
  await ui.unmount()
})

test('a scan a minute old is made again', async ($, on) => {
  const host = newHost({ store: left(SHARED, NOW - 60_000) })
  await start($, on, [], host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 2)).toEqual(['⋎ 1', '↑ 1'])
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
  expect(await texts(ui, 2)).toEqual(['⋎ 1', '↑ 1'])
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
  const held: Record<string, unknown> = { 'scan-started': NOW, 'scan-settings': scanSignature(settingsFrom({})) }
  on('store.get', (_, e) => ({ value: held[e.key], version: 1 }))
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // Nothing found yet, and no question mark either: no pill at all.
  expect(await ui.findAll({ type: 'Client' })).toEqual([])
  held['scan-result'] = SHARED
  await clock.advance(5_000)
  expect(await texts(ui, 1)).toEqual(['⋎ 2'])
  expect(host.ghCalls).toEqual([])
  await ui.unmount()
})

test('a scan that breaks keeps its question mark until the next scan', async ($, on) => {
  const clock = await start($, on, [], newHost({ listFails: true }))
  await clock.settle()
  // Polls between two scans read what the broken one left, for every session.
  await clock.advance(10_000)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⋎ ?'])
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
  expect(await texts(ui, 1)).toEqual(['⋎ 2'])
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
  expect(await texts(ui, 3)).toEqual(['At work', 'repoA Moved', '● 1'])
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
  expect(await texts(ui, 3)).toEqual(['● 1', '⋎ 1', '↑ 1'])

  // Each draw is one more the app wants answered within 2 s, however busy the machine is.
  draws = 0
  for (let i = 0; i < 12; i++) await clock.advance(5_000)
  await tick()
  expect(draws).toBe(0)

  // A change still shows at the next poll.
  rows.push({ state: 'unread' })
  await clock.advance(5_000)
  await tick()
  expect(await shown(ui)).toEqual(['● 2', '⋎ 1', '↑ 1'])
  await ui.unmount()
})

// A list of this many branches, in a window tall enough for them all, passes the size a
// drawing may have: hovering its counter fails the pill for real, with the same `ui.fault` as
// a draw the app got no answer to.
const TALL = { ...CELL, props: { ...CELL.props, floatRows: 1_000 } }
const HUGE = {
  ...SHARED,
  count: 900,
  names: [],
  items: Array.from({ length: 900 }, (_, i) => ({ repo: 'repoC', name: `b${i}` })),
}

/** The counters of the pill drawn now, whatever its key, or null while it is dead. */
async function alive(ui: {
  findAll: (q: { type: 'Client' } | { type: 'Box'; in: string }) => Promise<{ key?: string; text: string }[]>
}) {
  const [client] = await ui.findAll({ type: 'Client' })
  if (!client?.key) return null
  try {
    const found = (await ui.findAll({ type: 'Box', in: client.key })).filter(b => b.key?.startsWith('counter-'))
    return { key: client.key, texts: found.map(b => plain(b.text)) }
  } catch {
    return null
  }
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a pill whose drawing failed comes back by itself, later each time (${surface})`, async ($, on) => {
    const clock = await start($, on, [], newHost({ store: left(HUGE, NOW) }))
    await clock.settle()
    const ui = await $.ui.mount({ ...TALL, surface })
    const fail = async (key: string) => {
      await ui.pointer({ type: 'move', x: 0, y: 0, in: key })
      expect(await alive(ui)).toBe(null)
    }

    const first = await alive(ui)
    expect(first?.texts).toEqual(['⋎ 900'])
    await fail(first!.key)
    await clock.advance(4_999)
    expect(await alive(ui)).toBe(null)
    await clock.advance(1)
    const second = await alive(ui)
    expect(second?.texts).toEqual(['⋎ 900'])

    // A pill that fails every time is not drawn again in a loop: the wait doubles.
    await fail(second!.key)
    await clock.advance(9_999)
    expect(await alive(ui)).toBe(null)
    await clock.advance(1)
    expect((await alive(ui))?.texts).toEqual(['⋎ 900'])
    await ui.unmount()
  })
}

test('one stall that fails the pill in two windows counts as one failure', async ($, on) => {
  const clock = await start($, on, [], newHost({ store: left(HUGE, NOW) }))
  await clock.settle()
  const windows = [await $.ui.mount({ ...TALL, surface: 'desktop' }), await $.ui.mount({ ...TALL, surface: 'desktop' })]
  for (const ui of windows) await ui.pointer({ type: 'move', x: 0, y: 0 })
  await clock.advance(5_000)
  const keys: string[] = []
  for (const ui of windows) {
    const pill = await alive(ui)
    expect(pill?.texts).toEqual(['⋎ 900'])
    keys.push(pill!.key)
  }
  expect(keys[0]).toBe(keys[1])

  // The second failure waits 10 s, not the 20 s of a third.
  await windows[0]!.pointer({ type: 'move', x: 0, y: 0 })
  await clock.advance(10_000)
  expect((await alive(windows[0]!))?.texts).toEqual(['⋎ 900'])
  for (const ui of windows) await ui.unmount()
})

test('the wait before a failed pill is drawn again doubles up to five minutes', () => {
  expect([0, 1, 2, 5, 6, 7, 5000].map(retryDelay)).toEqual([5_000, 10_000, 20_000, 160_000, 300_000, 300_000, 300_000])
})

// ---------------------------------------------------------------------------------------
// The language of the lists.

/** One session waiting with no title, one finished outside every repository, one at work. */
const SPOKEN = [
  { sessionId: 'local_t1', title: '', cwd: `${ROOT}\\repoA`, state: 'needs_input', link: 'claude://claude.ai/epitaxy/local_t1' },
  { sessionId: 'local_t2', title: 'Done', cwd: 'C:\\elsewhere', state: 'unread', link: 'claude://claude.ai/epitaxy/local_t2' },
  { sessionId: 'local_t3', title: 'Busy', cwd: `${ROOT}\\repoA`, state: 'working', link: 'claude://claude.ai/epitaxy/local_t3' },
]

const WORDS = {
  en: {
    waiting: ['Waiting for an answer', 'repoA untitled'],
    unread: ['Finished, not read yet', 'Done'],
    working: ['At work', 'repoA Busy'],
    branches: ['Branches with no PR, not on the default branch', 'repoB wip · no session'],
    prs: ['Open PRs, not merged yet', 'repoA #12 Open work · no session'],
    failed: 'repoA scan failed',
  },
  fr: {
    waiting: ['En attente de réponse', 'repoA sans titre'],
    unread: ['Terminées, pas encore lues', 'Done'],
    working: ['En cours', 'repoA Busy'],
    branches: ['Branches sans PR, pas sur la branche par défaut', 'repoB wip · aucune session'],
    prs: ['PR ouvertes, pas encore mergées', 'repoA #12 Open work · aucune session'],
    failed: 'repoA scan impossible',
  },
}

for (const language of ['en', 'fr'] as const) {
  const words = WORDS[language]
  // English is what the lists read when nothing is set.
  const options: PluginOptions = language === 'en' ? {} : { language }

  test(`every list is written in the language set (${language})`, { options }, async ($, on) => {
    await start($, on, SPOKEN, newHost())

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    const pill = ['● 1', '● 1', '● 1', '⋎ 1', '↑ 1']
    expect(await listOf(ui, pill, 0, 1)).toEqual(words.waiting)
    expect(await listOf(ui, pill, 1, 1)).toEqual(words.unread)
    expect(await listOf(ui, pill, 2, 1)).toEqual(words.working)
    expect(await listOf(ui, pill, 3, 1)).toEqual(words.branches)
    expect(await listOf(ui, pill, 4, 1)).toEqual(words.prs)
    await ui.unmount()
  })

  test(`a repository whose scan failed is named in the list (${language})`, { options }, async ($, on) => {
    await start($, on, [], newHost({ ghFailsIn: 'A' }))

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    expect(await listOf(ui, ['⋎ 1'], 0, 2)).toEqual([...words.branches, words.failed])
    await ui.unmount()
  })
}

// ---------------------------------------------------------------------------------------
// Which counters are drawn, and how.

test('a counter turned off is not drawn', { options: { showUnread: false, showBranches: false } }, async ($, on) => {
  await start($, on, SESSIONS, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['● 3', '● 4', '↑ 1'])).toEqual(['● 3', '● 4', '↑ 1'])
  await ui.unmount()
})

test('each counter can be turned off by itself', { options: { showWaiting: false, showWorking: false, showPrs: false } }, async ($, on) => {
  await start($, on, SESSIONS, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['● 2', '⋎ 1'])).toEqual(['● 2', '⋎ 1'])
  await ui.unmount()
})

test(
  'with the session counters off, a session list that cannot be read draws nothing',
  { options: { showWaiting: false, showUnread: false, showWorking: false } },
  async ($, on) => {
    await startBlind($, on)

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    for (let i = 0; i < 30; i++) await tick()
    expect(await ui.findAll({ type: 'Client' })).toEqual([])
    await ui.unmount()
  },
)

test('with one session counter left, a session list that cannot be read shows its question mark', { options: { showWaiting: false, showUnread: false } }, async ($, on) => {
  await startBlind($, on)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['● ?'])
  await ui.unmount()
})

test('with the branch and PR counters off, neither git nor gh is run', { options: { showBranches: false, showPrs: false } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, DOTTED, host)
  await clock.settle()
  await clock.advance(120_000)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['● 2', '● 1', '● 1'])).toEqual(['● 2', '● 1', '● 1'])
  expect(host.ghCalls).toEqual([])
  expect(host.gitCalls).toEqual([])
  expect([...host.ranIn]).toEqual([])
  await ui.unmount()
})

test(
  'with the branch and PR counters off, a code folder that cannot be read draws no question mark',
  { options: { showBranches: false, showPrs: false } },
  async ($, on) => {
    const clock = await start($, on, [{ state: 'idle' }], newHost({ listFails: true }))
    await clock.settle()

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    for (let i = 0; i < 30; i++) await tick()
    expect(await ui.findAll({ type: 'Client' })).toEqual([])
    await ui.unmount()
  },
)

test('with the PR counter off, the account is not asked for', { options: { showPrs: false } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1'])).toEqual(['⋎ 1'])
  // The branch counter still needs the open and merged PRs of each repository.
  expect([...host.ghCalls].sort()).toEqual(['A:merged', 'A:open', 'B:merged', 'B:open'])
  await ui.unmount()
})

test('with the PR counter off, an account gh cannot name breaks nothing', { options: { showPrs: false } }, async ($, on) => {
  const clock = await start($, on, [], newHost({ whoFails: true }))
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1'])).toEqual(['⋎ 1'])
  await ui.unmount()
})

test('with the branch counter off, only the open PRs are asked for', { options: { showBranches: false } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['↑ 1'])).toEqual(['↑ 1'])
  expect([...host.ghCalls].sort()).toEqual(['A:open', 'B:open', 'user'])
  // Git still says whether the repository has a remote default branch, and nothing more.
  expect([...new Set(host.gitCalls)].sort()).toEqual(['A:symbolic-ref', 'B:symbolic-ref'])
  await ui.unmount()
})

test('with the branch counter off, a failed scan is marked on the PR counter', { options: { showBranches: false } }, async ($, on) => {
  await start($, on, [{ state: 'idle' }], newHost({ ghFails: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 1)
  const marks = await counters(ui)
  // Dim like every mark, so that it is not read as a count.
  expect(marks.map(c => [c.text, c.color, c.dimColor])).toEqual([['↑ ?', 'success', true]])
  await ui.unmount()
})

test('with the branch counter off, a repository whose scan failed is named under the PRs', { options: { showBranches: false } }, async ($, on) => {
  await start($, on, [], newHost({ ghFailsIn: 'B' }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['↑ 1'], 0, 2)).toEqual([...WORDS.en.prs, 'repoB scan failed'])
  await ui.unmount()
})

test('with the branch counter off, the PR counter is drawn at zero for a repository left out', { options: { showBranches: false } }, async ($, on) => {
  await start($, on, [], newHost({ ghFailsIn: 'A' }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['↑ 0'], 0, 1)).toEqual(['Open PRs, not merged yet', 'repoA scan failed'])
  await ui.unmount()
})

test('with both counters on, a repository whose scan failed is named under the branches alone', async ($, on) => {
  await start($, on, [], newHost({ ghFailsIn: 'B' }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['⋎ 0', '↑ 1']
  expect(await listOf(ui, pill, 0, 1)).toEqual(['Branches with no PR, not on the default branch', 'repoB scan failed'])
  expect(await listOf(ui, pill, 1, 1)).toEqual(WORDS.en.prs)
  await ui.unmount()
})

test('each counter is drawn in its own color, the usual ones when nothing is set', async ($, on) => {
  await start($, on, SESSIONS, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await colored(ui, 5)).toEqual([
    ['● 3', 'warning'],
    ['● 2', 'suggestion'],
    ['● 4', 'text'],
    ['⋎ 1', 'merged'],
    ['↑ 1', 'success'],
  ])
  await ui.unmount()
})

const DRESSED: PluginOptions = {
  waitingColor: 'warning',
  waitingGlyph: '!',
  unreadColor: '#111111',
  unreadGlyph: 'ok',
  workingColor: '#222222',
  workingGlyph: '…',
  branchesColor: '#333333',
  branchesGlyph: 'br',
  prsColor: '#444444',
  prsGlyph: 'PR',
}

test('each counter is drawn in the color and with the symbol set for it', { options: DRESSED }, async ($, on) => {
  await start($, on, SESSIONS, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await colored(ui, 5)).toEqual([
    ['! 3', 'warning'],
    ['ok 2', '#111111'],
    ['… 4', '#222222'],
    ['br 1', '#333333'],
    ['PR 1', '#444444'],
  ])
  await ui.unmount()
})

test('a symbol of several characters is drawn whole, in as many cells', { options: DRESSED }, async ($, on) => {
  await start($, on, DOTTED, newHost())

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await until(() => false)
  const parts = (await ui.findAll({ type: 'Box', in: 'pill' })).filter(b => b.text === 'br⠀')
  expect(parts.map(b => b.props.width)).toEqual([3])
  await ui.unmount()
})

test('a question mark is drawn with the symbol and color of its counter', { options: DRESSED }, async ($, on) => {
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  mock.clock(on, { now: NOW })
  mock.store(on)
  fakeHost(on, newHost({ ghFails: true }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  const marks = await counters(ui)
  // Dim, so that a mark is not read as a count.
  expect(marks.map(c => [c.text, c.color, c.dimColor])).toEqual([
    ['… ?', '#222222', true],
    ['br ?', '#333333', true],
  ])
  await ui.unmount()
})

test('a count is not drawn dim', async ($, on) => {
  await start($, on, [{ state: 'unread' }], newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 1)
  const [count] = await counters(ui)
  expect(count?.dimColor).toBe(false)
  await ui.unmount()
})

test("the hover list follows the person's theme when nothing is set", async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await listOf(ui, ['● 2', '● 1', '● 1'], 0, 2)
  // The veil that lifts the list is see-through: it lies on a ground that is not.
  const whole = ['Waiting for an answer repoA Ask first Ask second']
  expect(await drawnOn(ui, 'inverseText')).toEqual(whole)
  expect(await drawnOn(ui, '#80808033')).toEqual(whole)
  await ui.unmount()
})

test('the hover list is drawn on the colors set for it', { options: { listBackground: '#ffffff', listHighlight: '#dddddd' } }, async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await listOf(ui, ['● 2', '● 1', '● 1'], 0, 2)
  expect(await drawnOn(ui, '#ffffff')).toEqual(['Waiting for an answer repoA Ask first Ask second'])
  expect(await drawnOn(ui, '#80808033')).toEqual([])
  // Row 2 is the list's second line.
  await ui.pointer({ type: 'move', x: 1, y: 2 })
  for (let i = 0; i < 5; i++) await tick()
  expect(await drawnOn(ui, '#dddddd')).toEqual(['Ask second'])
  expect(await drawnOn(ui, '#80808044')).toEqual([])
  await ui.unmount()
})

// ---------------------------------------------------------------------------------------
// Whose pull requests and branches are counted.

test('a pull request is counted by whose it is, as set', () => {
  const mine = { login: 'me', is_bot: false }
  const theirs = { login: 'other', is_bot: false }
  const bot = { login: 'app/dependabot', is_bot: true }
  const of = (scope: 'mine' | 'not-bots' | 'all') => [mine, theirs, bot, undefined, {}].map(author => isCountedPr(author, scope, 'me'))
  expect(of('mine')).toEqual([true, false, false, false, false])
  // One gh names no author for is not known to be a bot's.
  expect(of('not-bots')).toEqual([true, true, false, true, true])
  expect(of('all')).toEqual([true, true, true, true, true])
})

test("every open PR is counted when set so, and the account is not asked for", { options: { prScope: 'all' } }, async ($, on) => {
  const host = newHost()
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 1', '↑ 4'], 1, 4)).toEqual([
    'Open PRs, not merged yet',
    'repoA #12 · Work on open',
    'repoA #13 Bump · no session',
    'repoA #14 Their work · no session',
    'repoA #15 Orphan · no session',
  ])
  expect(whoCalls(host)).toBe(0)
  await ui.unmount()
})

test('every open PR is counted when set so, even when gh cannot name its account', { options: { prScope: 'all' } }, async ($, on) => {
  await start($, on, [], newHost({ whoFails: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1', '↑ 4'])).toEqual(['⋎ 1', '↑ 4'])
  await ui.unmount()
})

test("a bot's open PR is left out when set so", { options: { prScope: 'not-bots' } }, async ($, on) => {
  const host = newHost()
  await start($, on, [], host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 1', '↑ 3'], 1, 3)).toEqual([
    'Open PRs, not merged yet',
    'repoA #12 Open work · no session',
    'repoA #14 Their work · no session',
    'repoA #15 Orphan · no session',
  ])
  expect(whoCalls(host)).toBe(0)
  await ui.unmount()
})

test('a branch with no commit of mine is not counted', async ($, on) => {
  const host = newHost({ authors: 'other@example.com\n' })
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['↑ 1'])).toEqual(['↑ 1'])
  await ui.unmount()
})

test('a branch with no commit of mine is counted when every branch is', { options: { branchScope: 'all' } }, async ($, on) => {
  const host = newHost({ authors: 'other@example.com\n' })
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 1', '↑ 1'], 0, 1)).toEqual(['Branches with no PR, not on the default branch', 'repoB wip · no session'])
  // Whose commits they are is not asked for at all.
  expect(host.gitCalls.filter(call => /:(log|config)$/.test(call))).toEqual([])
  await ui.unmount()
})

test('a branch whose commits carry another address of mine is counted', { options: { myEmails: 'old@example.com; Other@Example.com' } }, async ($, on) => {
  const clock = await start($, on, [], newHost({ authors: 'other@example.com\n' }))
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1', '↑ 1'])).toEqual(['⋎ 1', '↑ 1'])
  await ui.unmount()
})

// ---------------------------------------------------------------------------------------
// Where repositories are looked for.

test('several code folders are named between semicolons, none twice', () => {
  expect(codeRoots('~/code', HOME)).toEqual(['C:/Users/me/code'])
  expect(codeRoots('~/code;D:\\src\\', HOME)).toEqual(['C:/Users/me/code', 'D:/src'])
  expect(codeRoots(' ~/code ; ;D:/src;', HOME)).toEqual(['C:/Users/me/code', 'D:/src'])
  expect(codeRoots('D:/src;D:\\src\\;~/code;D:/src', HOME)).toEqual(['D:/src', 'C:/Users/me/code'])
  expect(codeRoots(';', HOME)).toEqual([])
  // Two folders that differ by case are two folders where the system tells them apart.
  expect(codeRoots('/home/me/Code;/home/me/code', '/home/me')).toEqual(['/home/me/Code', '/home/me/code'])
})

test('every code folder is scanned, and a session is tied to the repository of its own folder', { options: { codeRoot: 'D:\\src;E:\\work' } }, async ($, on) => {
  const host = newHost()
  // Both folders hold a repoB with a wip branch: the session works in the second one's.
  const there = { sessionId: 'local_e1', title: 'Wip at work', cwd: 'E:\\work\\repoB\\.claude\\worktrees\\z', branch: 'wip', state: 'idle', link: 'claude://claude.ai/epitaxy/local_e1' }
  const clock = await start($, on, [there], host)
  await clock.settle()
  expect(host.listed).toEqual(['D:/src', 'E:/work'])
  expect([...host.ranIn]).toEqual(['D:/src/repoA', 'D:/src/repoB', 'E:/work/repoA', 'E:/work/repoB'])

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 2', '↑ 2'], 0, 2)).toEqual([
    'Branches with no PR, not on the default branch',
    'repoB wip · no session',
    'repoB wip · Wip at work',
  ])
  await ui.unmount()
})

test('a code folder named twice is scanned once', { options: { codeRoot: 'D:\\src;D:/src/' } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['D:/src'])
  expect([...host.ranIn]).toEqual(['D:/src/repoA', 'D:/src/repoB'])
})

test('a code folder inside another does not count its repositories twice', { options: { codeRoot: 'D:\\src;D:\\src\\repoA' } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1', '↑ 1'])).toEqual(['⋎ 1', '↑ 1'])
  await ui.unmount()
})

test('a code folder that is itself a repository is that one repository', { options: { codeRoot: 'D:\\src\\repoA' } }, async ($, on) => {
  const host = newHost()
  const inside = { sessionId: 'local_o1', title: 'Only one', cwd: 'D:\\src\\repoA\\.claude\\worktrees\\x', branch: 'feat/open', state: 'idle', link: 'claude://claude.ai/epitaxy/local_o1' }
  const clock = await start($, on, [inside], host)
  await clock.settle()
  // It is not searched: it is the repository.
  expect(host.listed).toEqual([])
  expect([...host.ranIn]).toEqual(['D:/src/repoA'])

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['↑ 1'], 0, 1)).toEqual(['Open PRs, not merged yet', 'repoA #12 · Only one'])
  await ui.unmount()
})

/**
 * One code folder with repositories at three depths: solo and a hidden .dotfiles at the
 * first, two under org at the second, one under org/deep at the third. Repositories
 * also sit where no search goes: under a hidden folder, under node_modules, inside solo.
 */
const DEEP = {
  tree: {
    'D:/src': ['org', 'solo', '.cache', 'node_modules', '.dotfiles'],
    'D:/src/org': ['repoA', 'repoB', 'deep'],
    'D:/src/org/deep': ['far'],
    'D:/src/.cache': ['hidden'],
    'D:/src/node_modules': ['pkg'],
    'D:/src/solo': ['inner'],
    'D:/src/.dotfiles': [],
    'D:/src/org/repoA': [],
    'D:/src/org/repoB': [],
    'D:/src/org/deep/far': [],
  },
  gitDirs: [
    'D:/src/solo',
    'D:/src/.dotfiles',
    'D:/src/org/repoA',
    'D:/src/org/repoB',
    'D:/src/org/deep/far',
    'D:/src/.cache/hidden',
    'D:/src/node_modules/pkg',
    'D:/src/solo/inner',
  ],
}

test('one level under the code folder is searched when nothing is set', { options: { codeRoot: 'D:\\src' } }, async ($, on) => {
  const host = newHost(DEEP)
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['D:/src'])
  // A hidden folder that is a repository counts like any other.
  expect([...host.ranIn].sort()).toEqual(['D:/src/.dotfiles', 'D:/src/solo'])
})

test('repositories are found as deep as set, and named by their path under the code folder', { options: { codeRoot: 'D:\\src', scanDepth: 2 } }, async ($, on) => {
  const host = newHost(DEEP)
  const rows = [
    // A worktree of org/repoB on wip.
    { sessionId: 'local_g1', title: 'Deep wip', cwd: 'D:\\src\\org\\repoB\\.claude\\worktrees\\z', branch: 'wip', state: 'idle', link: 'claude://claude.ai/epitaxy/local_g1' },
    // A session at work in a folder of org/repoA.
    { sessionId: 'local_g2', title: 'Deep work', cwd: 'D:\\src\\org\\repoA\\packages\\x', state: 'working', link: 'claude://claude.ai/epitaxy/local_g2' },
  ]
  const clock = await start($, on, rows, host)
  await clock.settle()
  // Neither a repository, nor a hidden folder, nor node_modules is searched for more.
  expect(host.listed).toEqual(['D:/src', 'D:/src/org'])
  expect([...host.ranIn].sort()).toEqual(['D:/src/.dotfiles', 'D:/src/org/repoA', 'D:/src/org/repoB', 'D:/src/solo'])

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['● 1', '⋎ 3', '↑ 1']
  expect(await listOf(ui, pill, 0, 1)).toEqual(['At work', 'org/repoA Deep work'])
  expect(await listOf(ui, pill, 1, 3)).toEqual([
    'Branches with no PR, not on the default branch',
    'org/repoB wip · Deep wip',
    'solo wip · no session',
    '.dotfiles wip · no session',
  ])
  expect(await listOf(ui, pill, 2, 1)).toEqual(['Open PRs, not merged yet', 'org/repoA #12 Open work · no session'])
  await ui.unmount()
})

test('the search stops at the depth set', { options: { codeRoot: 'D:\\src', scanDepth: 3 } }, async ($, on) => {
  const host = newHost(DEEP)
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['D:/src', 'D:/src/org', 'D:/src/org/deep'])
  expect([...host.ranIn].sort()).toEqual([
    'D:/src/.dotfiles',
    'D:/src/org/deep/far',
    'D:/src/org/repoA',
    'D:/src/org/repoB',
    'D:/src/solo',
  ])
})

test(
  'with the branch and PR counters off, sessions are still named by the repositories found',
  { options: { codeRoot: 'D:\\src', scanDepth: 2, showBranches: false, showPrs: false } },
  async ($, on) => {
    const host = newHost(DEEP)
    const rows = [{ sessionId: 'local_g2', title: 'Deep work', cwd: 'D:\\src\\org\\repoA\\packages\\x', state: 'working', link: 'claude://claude.ai/epitaxy/local_g2' }]
    const clock = await start($, on, rows, host)
    await clock.settle()

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    expect(await listOf(ui, ['● 1'], 0, 1)).toEqual(['At work', 'org/repoA Deep work'])
    expect(host.gitCalls).toEqual([])
    expect(host.ghCalls).toEqual([])
    await ui.unmount()
  },
)

test('a folder under the code folder that cannot be read holds nothing, and breaks nothing', { options: { codeRoot: 'D:\\src', scanDepth: 2 } }, async ($, on) => {
  const { 'D:/src/org': _unreadable, ...tree } = DEEP.tree
  const host = newHost({ ...DEEP, tree })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect([...host.ranIn].sort()).toEqual(['D:/src/.dotfiles', 'D:/src/solo'])

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 2'], 0, 2)).toEqual([
    'Branches with no PR, not on the default branch',
    'solo wip · no session',
    '.dotfiles wip · no session',
  ])
  await ui.unmount()
})

test('a code folder that cannot be read is named, the others still count', { options: { codeRoot: 'D:\\src;E:\\gone' } }, async ($, on) => {
  const host = newHost(DEEP)
  const clock = await start($, on, [], host)
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 2'], 0, 3)).toEqual([
    'Branches with no PR, not on the default branch',
    'solo wip · no session',
    '.dotfiles wip · no session',
    'E:/gone scan failed',
  ])
  await ui.unmount()
})

test('a repository or a folder of repositories is left out by its name', () => {
  expect(isIgnored('repoA', ['repoa'])).toBe(true)
  expect(isIgnored('org/RepoA', ['org/repoa'])).toBe(true)
  // A folder named leaves out all it holds.
  expect(isIgnored('org/repoA', ['org'])).toBe(true)
  expect(isIgnored('org', ['org'])).toBe(true)
  // A name is a whole folder name, not the start of one.
  expect(isIgnored('organic', ['org'])).toBe(false)
  expect(isIgnored('repoA', ['org/repoa'])).toBe(false)
  expect(isIgnored('other/repoA', ['repoa'])).toBe(false)
  expect(isIgnored('repoA', ['repob', 'repoa'])).toBe(true)
  expect(isIgnored('repoA', [])).toBe(false)
})

test('a repository left out is not scanned', { options: { ignoreRepos: 'RepoB' } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()
  expect([...host.ranIn]).toEqual(['C:/Users/me/code/repoA'])

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['↑ 1'])).toEqual(['↑ 1'])
  await ui.unmount()
})

test('a folder left out is not searched', { options: { codeRoot: 'D:\\src', scanDepth: 3, ignoreRepos: 'org/deep;solo' } }, async ($, on) => {
  const host = newHost(DEEP)
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['D:/src', 'D:/src/org'])
  expect([...host.ranIn].sort()).toEqual(['D:/src/.dotfiles', 'D:/src/org/repoA', 'D:/src/org/repoB'])
})

test('a code folder that is a repository left out is not scanned', { options: { codeRoot: 'D:\\src\\repoA', ignoreRepos: 'repoA' } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()
  await clock.advance(5_000)
  expect([...host.ranIn]).toEqual([])
})

// ---------------------------------------------------------------------------------------
// How often git and GitHub are asked.

test('the wait between two scans grows with the gh calls of the last one', () => {
  const usual = settingsFrom({})
  expect(scanPeriodMs(usual, 0)).toBe(60_000)
  // 16 calls a scan fit a thousand an hour at one scan a minute, 17 do not.
  expect(scanPeriodMs(usual, 16)).toBe(60_000)
  expect(scanPeriodMs(usual, 17)).toBe(61_200)
  expect(scanPeriodMs(usual, 39)).toBe(140_400)
  // Rounded up: a scan a moment early would pass the limit.
  expect(scanPeriodMs(settingsFrom({ ghCallsPerHour: 7 }), 1)).toBe(514_286)
  expect(scanPeriodMs(settingsFrom({ ghCallsPerHour: 0 }), 39)).toBe(60_000)
  expect(scanPeriodMs(settingsFrom({ scanSeconds: 300 }), 39)).toBe(300_000)
  expect(scanPeriodMs(settingsFrom({ scanSeconds: 300, ghCallsPerHour: 100 }), 39)).toBe(1_404_000)
})

test('a scan is not made again before the wait set', { options: { scanSeconds: 120 } }, async ($, on) => {
  const host = newHost({ store: left(SHARED, NOW - 119_999) })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.ghCalls).toEqual([])
})

test('a scan is made again once the wait set has passed', { options: { scanSeconds: 120 } }, async ($, on) => {
  const host = newHost({ store: left(SHARED, NOW - 120_000) })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(openCalls(host)).toBe(1)
})

test('a scan that made many gh calls is not made again before its share of the hour has passed', async ($, on) => {
  // 39 calls at a thousand an hour: 140.4 s.
  const host = newHost({ store: left({ ...SHARED, ghCalls: 39 }, NOW - 140_399) })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.ghCalls).toEqual([])
})

test('a scan that made many gh calls is made again once its share of the hour has passed', async ($, on) => {
  const host = newHost({ store: left({ ...SHARED, ghCalls: 39 }, NOW - 140_400) })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(openCalls(host)).toBe(1)
})

test('with no limit set, a scan that made many gh calls is made again after the usual wait', { options: { ghCallsPerHour: 0 } }, async ($, on) => {
  const host = newHost({ store: left({ ...SHARED, ghCalls: 39 }, NOW - 60_000) })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(openCalls(host)).toBe(1)
})

test('each scan counts its gh calls, and the next one waits for them', { options: { ghCallsPerHour: 100 } }, async ($, on) => {
  const host = newHost()
  const clock = await start($, on, [], host)
  await clock.settle()
  // The account, then the open and the merged PRs of both repositories.
  expect([...host.ghCalls].sort()).toEqual(['A:merged', 'A:open', 'B:merged', 'B:open', 'user'])

  // Five calls at a hundred an hour: the next scan is due 180 s after this one started.
  await clock.advance(175_000)
  expect(host.ghCalls).toHaveLength(5)
  await clock.advance(5_000)
  await until(() => host.ghCalls.length >= 10)
  expect(host.ghCalls).toHaveLength(10)
})

test('a scan whose every gh call failed still counts them', { options: { ghCallsPerHour: 10 } }, async ($, on) => {
  const host = newHost({ ghFails: true })
  const clock = await start($, on, [], host)
  await clock.settle()
  // The account alone was asked for: at ten calls an hour the next scan is due 360 s later.
  expect(host.ghCalls).toEqual(['user'])
  await clock.advance(355_000)
  expect(host.ghCalls).toHaveLength(1)
  await clock.advance(5_000)
  await until(() => host.ghCalls.length >= 2)
  expect(host.ghCalls).toHaveLength(2)
})

test('the list of sessions is read as often as set', { options: { pollSeconds: 30 } }, async ($, on) => {
  const host = newHost({ quiet: true })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.sessionCalls).toBe(1)
  await clock.advance(29_999)
  expect(host.sessionCalls).toBe(1)
  await clock.advance(1)
  expect(host.sessionCalls).toBe(2)
})

test('the list of sessions is read every five seconds when nothing is set', async ($, on) => {
  const host = newHost({ quiet: true })
  const clock = await start($, on, [], host)
  await clock.settle()
  await clock.advance(4_999)
  expect(host.sessionCalls).toBe(1)
  await clock.advance(1)
  expect(host.sessionCalls).toBe(2)
})

test('a recent scan made with other settings is made again at once', { options: { prScope: 'all' } }, async ($, on) => {
  // Left a second ago by a session that counted my PRs alone.
  const host = newHost({ store: left(SHARED, NOW - 1_000, { prScope: 'mine' }) })
  await start($, on, [], host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1', '↑ 4'])).toEqual(['⋎ 1', '↑ 4'])
  await ui.unmount()
})

test('a recent scan made with the same settings is kept, whatever the settings are', { options: { prScope: 'all', scanDepth: 2 } }, async ($, on) => {
  const host = newHost({ store: left(SHARED, NOW - 1_000, { prScope: 'all', scanDepth: 2 }) })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.ghCalls).toEqual([])
})

test('a session whose settings differ from the others scans ahead of time once, not at every poll', async ($, on) => {
  const host = newHost({ store: null })
  // Another session, set otherwise, writes its own settings back after each of ours.
  const held: Record<string, { value: unknown; version: number }> = {
    'scan-started': { value: NOW - 1_000, version: 1 },
    'scan-result': { value: SHARED, version: 1 },
  }
  on('store.get', (_, e) => {
    if (e.key === 'scan-settings') return { value: "another session's", version: 1 }
    return { value: held[e.key]?.value, version: held[e.key]?.version ?? 0 }
  })
  on('store.set', (_, e) => {
    const version = held[e.key]?.version ?? 0
    const isSet = e.ifVersion === undefined || e.ifVersion === version
    if (isSet) held[e.key] = { value: e.value, version: version + 1 }
    return { value: e.ifVersion === undefined ? undefined : { isSet, version: version + 1 } }
  })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(openCalls(host)).toBe(1)

  // The polls of the next 55 seconds leave GitHub alone: the usual wait stands again.
  await clock.advance(55_000)
  expect(openCalls(host)).toBe(1)
  await clock.advance(5_000)
  await until(() => openCalls(host) > 1)
  expect(openCalls(host)).toBe(2)
})

// ---------------------------------------------------------------------------------------
// The systems the mod runs on.

test('a system that is not Windows is told from the name it says', () => {
  expect(unixOf('Darwin\n')).toBe('mac')
  expect(unixOf('Linux\n')).toBe('linux')
  expect(unixOf('Linux')).toBe('linux')
  // Any other hands a link over as Linux does.
  expect(unixOf('FreeBSD\n')).toBe('linux')
  expect(unixOf('')).toBe('linux')
})

test('a link is handed to the command of the system', () => {
  expect(opener('windows', 'claude://x')).toEqual(['explorer.exe', 'claude://x'])
  expect(opener('mac', 'claude://x')).toEqual(['open', 'claude://x'])
  expect(opener('linux', 'claude://x')).toEqual(['xdg-open', 'claude://x'])
})

// ---------------------------------------------------------------------------------------
// The app opened with a data folder of its own, for a second account.

const LOCAL = `${HOME}\\AppData\\Local`
const ROAMING = `${HOME}\\AppData\\Roaming`
const SECOND = `${HOME}\\ClaudeProfiles\\second`
/** The program of a session, where the app keeps it: in its data folder. */
const programIn = (folder: string) => `${folder}\\claude-code\\2.1.358\\30b9c0b19dc4\\claude.exe`
/** A session of the app whose data folder is `folder`. No variable the engine shows names it. */
const sessionOf = (folder: string): Partial<Host> => ({
  env: { USERPROFILE: HOME, OS: 'Windows_NT', LOCALAPPDATA: LOCAL, APPDATA: ROAMING },
  program: programIn(folder),
})

test("an app with a data folder of its own is told from the usual one by its sessions' program", () => {
  const folderOf = (program: string) => otherProfile(program, LOCAL, ROAMING)
  expect(folderOf(programIn(SECOND))).toBe(SECOND)
  // The folder nearest the program is the app's, whatever those above are called.
  expect(folderOf(programIn('D:\\claude-code\\2\\mine'))).toBe('D:\\claude-code\\2\\mine')
  // One kept beside the usual folder is not the usual one.
  expect(folderOf(programIn(`${ROAMING}\\Claude-second`))).toBe(`${ROAMING}\\Claude-second`)
  expect(folderOf(programIn(`${LOCAL}\\Claude-Data-2\\x`))).toBe(`${LOCAL}\\Claude-Data-2\\x`)
})

test('the usual data folder of the app, in each place Windows keeps it, is no other profile', () => {
  const folderOf = (program: string) => otherProfile(program, LOCAL, ROAMING)
  expect(folderOf(programIn(`${LOCAL}\\Claude-Data\\claude_pzs8sxrjxfjjc`))).toBe('')
  expect(folderOf(programIn(`${LOCAL}\\Packages\\Claude_pzs8sxrjxfjjc\\LocalCache\\Roaming\\Claude`))).toBe('')
  expect(folderOf(programIn(`${ROAMING}\\Claude`))).toBe('')
  // Windows tells no capital from a small letter.
  expect(folderOf(programIn(`${ROAMING}\\Claude`).toLowerCase())).toBe('')
})

test('a program that is in no data folder of the app names no profile', () => {
  const folderOf = (program: string) => otherProfile(program, LOCAL, ROAMING)
  expect(folderOf('')).toBe('')
  expect(folderOf(`${HOME}\\.local\\bin\\claude.exe`)).toBe('')
  // Claude Code installed with npm.
  expect(folderOf(`${ROAMING}\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`)).toBe('')
})

test("a session of a second account is opened in that account's app, not through Windows", async ($, on) => {
  const host = newHost(sessionOf(SECOND))
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.post({ open: 'local_s1' })

  await until(() => host.appRuns.length + host.opened.length > 0)
  // The app takes what follows `--` for a link, as Windows itself hands it one.
  expect(host.appRuns).toEqual([
    [`${LOCAL}\\Microsoft\\WindowsApps\\claude-desktop.exe`, `--user-data-dir=${SECOND}`, '--', 'claude://claude.ai/epitaxy/local_s1'],
  ])
  // Windows hands every link to the usual app, where the session is not found.
  expect(host.opened).toEqual([])
  // The program does not change while the session runs: it is looked for once.
  await ui.post({ open: 'local_s6' })
  await until(() => host.appRuns.length > 1)
  expect(host.appRuns[1]?.at(-1)).toBe('claude://claude.ai/epitaxy/local_s6')
  expect(host.programCalls).toBe(1)
  await ui.unmount()
})

for (const usual of [`${LOCAL}\\Claude-Data\\claude_pzs8sxrjxfjjc`, `${ROAMING}\\Claude`]) {
  test(`a session of the usual account, its data in ${usual}, is still opened through Windows`, async ($, on) => {
    const host = newHost(sessionOf(usual))
    await start($, on, LINKED, host)

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await texts(ui, 2)
    await ui.post({ open: 'local_s1' })

    await until(() => host.appRuns.length + host.opened.length > 0)
    expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s1'])
    expect(host.openedWith).toEqual(['explorer.exe'])
    expect(host.appRuns).toEqual([])
    await ui.unmount()
  })
}

for (const system of ['mac', 'linux'] as const) {
  test(`on ${system} the code folder is under HOME, and a session is opened by the system's own command`, async ($, on) => {
    const host = newHost({ system })
    const home = HOMES[system]
    const rows = [
      { sessionId: 'local_p1', title: 'Elsewhere', cwd: `${home}/code/repoB/.claude/worktrees/z`, branch: 'wip', state: 'idle', link: 'claude://claude.ai/epitaxy/local_p1' },
    ]
    const clock = await start($, on, rows, host)
    await clock.settle()
    expect(host.listed).toEqual([`${home}/code`])
    expect([...host.ranIn]).toEqual([`${home}/code/repoA`, `${home}/code/repoB`])

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    expect(await listOf(ui, ['⋎ 1', '↑ 1'], 0, 1)).toEqual(['Branches with no PR, not on the default branch', 'repoB wip · Elsewhere'])
    // The purple counter is tied to one session: a click on it opens that session.
    await ui.pointer({ type: 'leave', x: 0, y: 0 })
    await settled(ui, ['⋎ 1', '↑ 1'])
    await ui.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
    await until(() => host.opened.length > 0)
    expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_p1'])
    expect(host.openedWith).toEqual([system === 'mac' ? 'open' : 'xdg-open'])
    await ui.unmount()
  })
}

test('where both variables name a home folder, as in Git Bash on Windows, USERPROFILE is the one', async ($, on) => {
  const host = newHost({ env: { USERPROFILE: HOME, HOME: 'C:\\Users\\other', OS: 'Windows_NT' } })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['C:/Users/me/code'])
})

test('an empty USERPROFILE names no home folder: HOME does', async ($, on) => {
  const host = newHost({ env: { USERPROFILE: '', HOME: 'C:\\Users\\me', OS: 'Windows_NT' } })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.listed).toEqual(['C:/Users/me/code'])
})

// ---------------------------------------------------------------------------------------
// git and gh, answered as the real ones answer.

test('more open PRs than gh lists unasked are all counted', async ($, on) => {
  // gh pr list stops at thirty when it is not told how many.
  const clock = await start($, on, [], newHost({ moreOpen: 40 }))
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1', '↑ 41'])).toEqual(['⋎ 1', '↑ 41'])
  await ui.unmount()
})

test('a branch merged long ago is not counted, however many PRs were merged since', async ($, on) => {
  // The PR of feat/squashed is the forty-first gh lists, the most recent first.
  const clock = await start($, on, [], newHost({ mergedSince: 40 }))
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1', '↑ 1'])).toEqual(['⋎ 1', '↑ 1'])
  await ui.unmount()
})

test('a repository whose branches cannot be read is named as one whose scan failed', async ($, on) => {
  const clock = await start($, on, [], newHost({ refsFailIn: 'B' }))
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['⋎ 0', '↑ 1'], 0, 1)).toEqual(['Branches with no PR, not on the default branch', 'repoB scan failed'])
  await ui.unmount()
})

test('without gh on the machine, the scan shows its question mark, and keeps it between two scans', async ($, on) => {
  const clock = await start($, on, [{ state: 'idle' }], newHost({ ghMissing: true }))
  await clock.settle()
  // The polls before the next scan read what the broken one left for every session.
  await clock.advance(10_000)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['⋎ ?'])
  await ui.unmount()
})

test('the account is asked for outside every repository', async ($, on) => {
  const host = newHost({ quiet: true })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(host.accountInit).toEqual(['none'])
})

test('what is no folder is not looked into for a repository', async ($, on) => {
  const host = newHost({ quiet: true })
  const clock = await start($, on, [], host)
  await clock.settle()
  // The code folder holds repoA, repoB, a plain folder and a file, notes.txt.
  expect([...new Set(host.probed)].sort()).toEqual([
    'C:/Users/me/code/.git',
    'C:/Users/me/code/plain/.git',
    'C:/Users/me/code/repoA/.git',
    'C:/Users/me/code/repoB/.git',
  ])
})

// ---------------------------------------------------------------------------------------
// More on what is drawn.

test("with the PR counter off, no PR is drawn, whoever's are counted", { options: { showPrs: false, prScope: 'all' } }, async ($, on) => {
  const clock = await start($, on, [], newHost())
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await settled(ui, ['⋎ 1'])).toEqual(['⋎ 1'])
  await ui.unmount()
})

/** The words of the open list that are drawn grey. */
async function greyWords(ui: Ui): Promise<string[]> {
  const nested = (of: unknown): string[] => {
    if (typeof of !== 'object' || of === null) return []
    const el = of as Drawn
    if (el.type === 'Text' && el.props.color === 'inactive') return [wordsOf(el)]
    return (el.children ?? []).flatMap(nested)
  }
  return (await listRows(ui)).flatMap(nested)
}

test('of a line that opens nothing, only what says so is grey', async ($, on) => {
  const clock = await start($, on, [], newHost({ ghFailsIn: 'A' }))
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await listOf(ui, ['⋎ 1'], 0, 2)
  expect(await greyWords(ui)).toEqual([' · no session', 'scan failed'])
  // Under the pointer nothing is: the line's own ground is lighter.
  await ui.pointer({ type: 'move', x: 1, y: 1 })
  expect(await lit(ui)).toEqual(['repoB wip · no session'])
  expect(await greyWords(ui)).toEqual(['scan failed'])
  await ui.unmount()
})

test('nothing is grey in a line that opens a session, beside one that opens nothing', { options: { prScope: 'all' } }, async ($, on) => {
  const clock = await start($, on, LINKED, newHost())
  await clock.settle()

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['⋎ 1', '↑ 4']
  await listOf(ui, pill, 0, 1)
  expect(await greyWords(ui)).toEqual([])
  const lines = await listOf(ui, pill, 1, 4)
  expect(lines[1]).toBe('repoA #12 · Work on open')
  expect(await greyWords(ui)).toEqual([' · no session', ' · no session', ' · no session'])
  await ui.unmount()
})

test('the title, the counters and the repositories are drawn bold, the lines are not', async ($, on) => {
  await start($, on, DOTTED, newHost({ quiet: true }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await listOf(ui, ['● 2', '● 1', '● 1'], 0, 2)
  const weights = (await listRows(ui)).flatMap(textsIn).map(t => [wordsOf(t), t.props.weight, t.props.color])
  expect(weights).toEqual([
    ['Waiting for an answer', 'bold', 'text'],
    ['repoA', 'bold', expect.any(String)],
    ['Ask first', undefined, 'text'],
    ['Ask second', undefined, 'text'],
  ])
  const drawnCounters = (await ui.findAll({ type: 'Box', in: 'pill' })).filter(b => b.key?.startsWith('counter-'))
  expect(new Set(drawnCounters.flatMap(textsIn).map(t => t.props.weight))).toEqual(new Set(['bold']))
  await ui.unmount()
})

// ---------------------------------------------------------------------------------------
// How the list tells the repositories apart.

const GROUPS = { options: { listLayout: 'groups' } } as const

/** The open list's texts that name a repository, each with its color. */
const repoTexts = async (ui: Ui) =>
  (await listRows(ui))
    .filter(b => b.key !== 'title-0')
    .flatMap(textsIn)
    .filter(t => t.props.weight === 'bold')
    .map(t => [wordsOf(t), t.props.color] as const)

/** Sessions that wait, of two repositories in turn and of none. */
const MIXED = [
  ['m1', 'One', `${ROOT}\\repoA`],
  ['m2', 'Two', `${ROOT}\\longer-repo`],
  ['m3', 'Three', 'C:\\elsewhere'],
  ['m4', 'Four', `${ROOT}\\repoA`],
].map(([id, title, cwd]) => ({ sessionId: id, title, cwd, state: 'needs_input', link: `claude://claude.ai/epitaxy/${id}` }))

test('the repositories stand in a column as wide as the longest, each in its own color', async ($, on) => {
  const host = newHost({ quiet: true })
  await start($, on, MIXED, host)
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['● 4'], 0, 4)).toEqual(['Waiting for an answer', 'repoA One', 'longer-repo Two', 'Three', 'repoA Four'])
  const repos = await repoTexts(ui)
  expect(repos.map(([name]) => name)).toEqual(['repoA', 'longer-repo', 'repoA'])
  expect(repos[0]?.[1]).toBe(repos[2]?.[1])
  expect(repos[0]?.[1]).not.toBe(repos[1]?.[1])
  // Every line leaves the column its eleven cells and two blank ones, the one with no repository too.
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  expect(boxes.filter(b => b.key === 'repo').map(b => [b.text, b.props.width, b.props.paddingRight, b.props.flexShrink])).toEqual(
    ['repoA', 'longer-repo', '', 'repoA'].map(name => [name, 13, 1, 0]),
  )
  // Its text has the rest of the list: 21 cells for the title, 13 of them gone, and the blank
  // cell at the right edge.
  expect(boxes.filter(b => b.key === 'text').map(b => [b.props.width, b.props.flexShrink])).toEqual(Array(4).fill([9, 0]))
  await ui.unmount()
})

test('with no repository in a list, its lines start at its edge', async ($, on) => {
  const ui = await long($, on)
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  expect(boxes.filter(b => b.key === 'repo')).toEqual([])
  expect(boxes.find(b => b.key === 'text')?.props.width).toBe(22)
  await ui.unmount()
})

test('a list is 70 cells wide at most, and a repository takes 24 of them at most', async ($, on) => {
  const repo = 'r'.repeat(40)
  const cwd = `${ROOT}\\${repo}`
  await start($, on, [{ sessionId: 'x', title: 'T'.repeat(90), cwd, state: 'needs_input' }], newHost({ quiet: true }))
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await listOf(ui, ['● 1'], 0, 1)
  const boxes = await ui.findAll({ type: 'Box', in: 'pill' })
  expect(boxes.find(b => b.key === 'list')?.props.width).toBe(70 + 2)
  expect(boxes.find(b => b.key === 'repo')?.props.width).toBe(24 + 2)
  expect(boxes.find(b => b.key === 'text')?.props.width).toBe(70 - 26 + 1)
  await ui.unmount()
})

// The app cuts a text that fills its box to the cell (seen on 2027-01-01: a line of 50 cells
// in a box of 50 lost its last three).
test('no text fills its box: a cell is left over in each', { options: { prScope: 'all' } }, async ($, on) => {
  await start($, on, [...MIXED, ...LINKED], newHost())
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 3)
  const pill = (await shown(ui)).slice()
  await listOf(ui, pill, pill.length - 1, 4)
  const rows = (await listRows(ui)).filter(b => b.key?.startsWith('line-'))
  const room = rows.flatMap(row => (row as unknown as Drawn).children as Drawn[]).filter(b => b.type === 'Box')
    .map(b => Number(b.props.width) - Number(b.props.paddingRight ?? 0) - [...wordsOf(b)].length)
  expect(room.length).toBe(8)
  expect(Math.min(...room)).toBe(1)
  // The title and the headings have theirs in the list's right edge.
  for (const row of await listRows(ui)) expect([row.key, row.props.paddingRight, row.props.paddingX]).toEqual([row.key, undefined, undefined])
  await ui.unmount()
})

test('in groups, each repository heads its own lines, and those of none come first', GROUPS, async ($, on) => {
  await start($, on, MIXED, newHost({ quiet: true }))
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['● 4'], 0, 6)).toEqual([
    'Waiting for an answer', 'Three', 'repoA 2', 'One', 'Four', 'longer-repo 1', 'Two',
  ])
  const [first, second] = await repoTexts(ui)
  expect([first?.[0], second?.[0]]).toEqual(['repoA 2', 'longer-repo 1'])
  // A stripe down the left edge keeps the color of the group once its heading is scrolled away.
  const rows = await listRows(ui)
  const stripes = rows.map(row =>
    (row as unknown as Drawn).children.map(c => (c as Drawn).props).filter(props => props?.position === 'absolute'),
  )
  const stripe = (color: unknown) => [{ position: 'absolute', top: 0, left: 0, width: 0.5, height: 1, backgroundColor: color }]
  const [a, b] = [stripe(first?.[1]), stripe(second?.[1])]
  expect(stripes).toEqual([[], [], a, a, a, b, b])
  expect(first?.[1]).not.toBe(second?.[1])
  // A line is set in under its heading.
  expect(rows.map(row => row.props.paddingLeft)).toEqual([1, 3, 1, 3, 3, 1, 3])
  await ui.unmount()
})

test('in groups, a heading is neither lit nor opened, and the lines under it are', GROUPS, async ($, on) => {
  const host = newHost({ quiet: true })
  await start($, on, MIXED, host)
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const list = await listOf(ui, ['● 4'], 0, 6)
  for (const [y, text, id] of [[2, null, null], [1, 'Three', 'm3'], [4, 'Four', 'm4'], [5, null, null], [6, 'Two', 'm2']] as const) {
    await ui.pointer({ type: 'move', x: 4, y })
    expect(await lit(ui)).toEqual(text === null ? [] : [text])
    const before = host.opened.length
    await ui.pointer({ type: 'down', x: 4, y, ...LEFT })
    if (id !== null) await until(() => host.opened.length > before)
    else for (let i = 0; i < 5; i++) await tick()
    expect(host.opened.slice(before)).toEqual(id === null ? [] : [`claude://claude.ai/epitaxy/${id}`])
    expect((await shown(ui)).slice(0, -1)).toEqual(list)
  }
  await ui.unmount()
})

test('in groups, a list with no repository has no heading, and its lines are not set in', GROUPS, async ($, on) => {
  const ui = await long($, on)
  expect(await shown(ui)).toEqual(windowFrom(0))
  const rows = await listRows(ui)
  expect(rows.find(b => b.key === 'line-0')?.props.paddingLeft).toBe(1)
  await ui.unmount()
})

test('in groups, a heading takes a row of a list that is cut, and scrolls with it', GROUPS, async ($, on) => {
  const rows = MANY.map((row, i) => ({ ...row, cwd: `${ROOT}\\${i < 12 ? 'repoA' : 'repoB'}` }))
  const host = newHost({ quiet: true })
  await start($, on, rows, host)
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // Thirty lines and two headings, ten at a time.
  expect(await listOf(ui, ['● 30'], 0, 12)).toEqual(['Waiting for an answer', '▲', 'repoA 12', ...asks(0, 9), '▼ 22'])
  await ui.pointer({ type: 'down', ...DOWN, ...LEFT })
  expect((await shown(ui)).slice(1, -1)).toEqual(['▲ 10', ...asks(9, 12), 'repoB 18', ...asks(12, 18), '▼ 12'])
  await ui.pointer({ type: 'move', x: 3, y: 6 })
  expect(await lit(ui)).toEqual(['Ask 12'])
  await ui.pointer({ type: 'down', x: 3, y: 6, ...LEFT })
  await until(() => host.opened.length > 0)
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_m12'])
  await ui.unmount()
})

test('in groups, a list is as wide as its widest line, set in, or its widest heading', () => {
  const entry = (repo: string, name: string) => ({ repo, color: 'red', name, detail: '', sessionId: '' })
  const width = (entries: ReturnType<typeof entry>[]) =>
    listFor({
      items: [{ key: 'k', color: '', text: '', isDim: false, title: 'T', entries }],
      rows: 14, clicks: settingsFrom({}).clicks, listBackground: '', listHighlight: '', listLayout: 'groups',
    }, { hovered: 'k' })?.width
  expect(width([entry('repo', 'a longer name')])).toBe(13 + 2 + 2)
  expect(width([entry('a-long-repository', 'name')])).toBe(17 + 2 + 2)
  expect(width([entry('', 'a longer name')])).toBe(13 + 2)
})

test('a repository has the same color in every list', async ($, on) => {
  await start($, on, DOTTED, newHost())
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const pill = ['● 2', '● 1', '● 1', '⋎ 1', '↑ 1']
  const seen: Record<string, Set<unknown>> = {}
  for (const n of [0, 1, 2, 3, 4]) {
    await listOf(ui, pill, n, 1)
    for (const [name, color] of await repoTexts(ui)) (seen[name] ??= new Set()).add(color)
  }
  expect(Object.keys(seen).sort()).toEqual(['repoA', 'repoB'])
  expect([seen.repoA?.size, seen.repoB?.size]).toEqual([1, 1])
  expect([...(seen.repoA ?? [])]).not.toEqual([...(seen.repoB ?? [])])
  await ui.unmount()
})

test('no color serves twice while one is free, and none three times while one served once', () => {
  const names = Array.from({ length: 2 * REPO_COLORS.length }, (_, i) => `repo-${i}`)
  const uses = (count: number) => {
    const colors = repoColors(names.slice(0, count))
    return REPO_COLORS.map(color => [...colors.values()].filter(c => c === color).length)
  }
  expect(new Set(uses(REPO_COLORS.length))).toEqual(new Set([1]))
  expect(new Set(uses(2 * REPO_COLORS.length))).toEqual(new Set([2]))
  expect(Math.max(...uses(REPO_COLORS.length + 1))).toBe(2)
  // Named twice, a repository takes one color; no repository takes none.
  expect([...repoColors(['a', 'a', '']).keys()]).toEqual(['a'])
})

test('a color comes from the name, so that a new repository leaves most of the others theirs', () => {
  const alone = ['repoA', 'repoB', 'backend', 'website', 'toolbox'].map(name => repoColors([name]).get(name))
  expect(new Set(alone).size).toBeGreaterThan(2)
  expect(repoColors(['toolbox', 'website']).get('toolbox')).toBe(alone[4])
})

/** The color of each repository in the lists of sessions at work in `names`, `scanned` being those the scan found. */
const colorsIn = (names: string[], scanned: string[]) => {
  const rows = names.map(name => ({ id: name, title: name, cwd: `D:/src/${name}`, branch: '', prNumber: 0, state: 'working', link: '' }))
  const work = { ...WORK, repos: scanned.map(name => ({ name, path: `D:/src/${name}` })) }
  const items = pillItems({ needsInput: 0, unread: 0, working: rows.length, rows, error: null }, work, USUAL, ['D:/src'])
  return Object.fromEntries(items.flatMap(item => item.entries).map(entry => [entry.repo, entry.color]))
}

test('as many repositories as there are colors are each in their own, however many the scan found', () => {
  // repoB has a branch in WORK. Seen in the app on 2027-01-01: two of three listed shared a color.
  const listed = ['backend', 'website', 'Games', 'notes', 'mobile']
  const scanned = [...listed, ...Array.from({ length: 20 }, (_, i) => `other-${i}`)]
  const colors = colorsIn(listed, scanned)
  expect(Object.keys(colors).sort()).toEqual([...listed, 'repoB'].sort())
  expect(new Set(Object.values(colors)).size).toBe(REPO_COLORS.length)
  // The order the sessions come in changes nothing.
  expect(colorsIn([...listed].reverse(), scanned)).toEqual(colors)
})

test('a repository keeps its color from one version of the mod to the next', () => {
  const alone = (name: string) => repoColors([name]).get(name)
  expect(['repoA', 'repoB', 'backend', 'website', 'toolbox'].map(alone)).toEqual(['success', 'merged', 'cyan', 'warning', 'suggestion'])
})

test('names of one length do not all want the same color', () => {
  const names = ['abcd', 'efgh', 'ijkl', 'mnop', 'qrst', 'uvwx']
  expect(new Set(names.map(name => repoColors([name]).get(name))).size).toBeGreaterThan(2)
})

const USUAL = settingsFrom({})

/** One branch of repoB with no PR, as a scan of D:/src holds it. */
const WORK: Branches = {
  count: 1,
  names: ['repoB/wip'],
  items: [{ repo: 'repoB', path: 'D:/src/repoB', name: 'wip' }],
  openPrs: [],
  failedRepos: [],
  repos: [{ name: 'repoB', path: 'D:/src/repoB' }],
  ghCalls: 3,
  error: null,
}

const drawn = (sessions: Counts | null, work: Branches | null, s = USUAL) =>
  pillItems(sessions, work, s, ['D:/src']).map(item => [item.text, item.isDim, item.entries.map(entry => `${entry.repo} ${textOf(entry)}`)])

test('the scan is drawn before the sessions are known', () => {
  expect(drawn(null, WORK)).toEqual([['⋎ 1', false, ['repoB wip · no session']]])
})

test('the scan is drawn beside a list of sessions that cannot be read', () => {
  // A failed read holds no session at all.
  const blind: Counts = { needsInput: 0, unread: 0, error: 'list_sessions failed' }
  expect(drawn(blind, WORK)).toEqual([
    ['● ?', true, []],
    ['⋎ 1', false, ['repoB wip · no session']],
  ])
})

test('with the branch and PR counters off, a scan that failed draws no question mark', () => {
  const off = settingsFrom({ showBranches: false, showPrs: false })
  expect(drawn(null, { count: 0, names: [], error: 'the store is gone' }, off)).toEqual([])
})

test('a count stored before branches were listed draws alone: no list, and no PR counter', () => {
  // Before 0.4.0 a scan held its count and names, neither split branches nor open PRs.
  expect(drawn(null, { count: 2, names: ['repoA/x', 'repoA/y'], error: null })).toEqual([['⋎ 2', false, []]])
})

// ---------------------------------------------------------------------------------------
// Which repository a folder is in.

test('a folder is in the deepest repository that holds it', () => {
  const outer = { name: 'repoA', path: 'D:/src/repoA' }
  const inner = { name: 'sub', path: 'D:/src/repoA/vendor/sub' }
  const roots = ['D:/src', 'D:/src/repoA/vendor']
  for (const repos of [
    [outer, inner],
    [inner, outer],
  ]) {
    expect(repoAt('D:\\src\\repoA\\vendor\\sub\\lib', { repos, roots })).toEqual(inner)
    expect(repoAt('D:\\src\\repoA\\lib', { repos, roots })).toEqual(outer)
  }
})

test("a repository's own folder is in it, a folder that only starts like it is not", () => {
  const repo = { name: 'org/repo', path: 'D:/src/org/repo' }
  const places = { repos: [repo], roots: ['D:/src'] }
  expect(repoAt('D:\\src\\org\\repo', places)).toEqual(repo)
  expect(repoAt('d:/SRC/org/repo/', places)).toEqual(repo)
  // Named as before any scan: by its first folder under the code folder.
  expect(repoAt('D:\\src\\org\\repo-two', places)).toEqual({ name: 'org', path: 'D:/src/org' })
})

test('of two repositories found at one folder, spelled otherwise, the first names it', () => {
  // Two code folders that lead to the same place, where case does not tell folders apart.
  const first = { name: 'org/repo', path: 'D:/src/org/repo' }
  const second = { name: 'repo', path: 'd:/src/org/repo' }
  expect(repoAt('D:/src/org/repo/lib', { repos: [first, second], roots: [] })).toEqual(first)
})

test('before any scan, a folder is named by its first folder under the code folder that holds it', () => {
  const places = { repos: [], roots: ['D:/src', 'E:/work'] }
  expect(repoAt('E:\\work\\repoZ\\lib', places)).toEqual({ name: 'repoZ', path: 'E:/work/repoZ' })
  expect(repoAt('F:\\elsewhere\\repoZ', places)).toBe(null)
  // A code folder itself is in no repository.
  expect(repoAt('E:\\work', places)).toBe(null)
})

// ---------------------------------------------------------------------------------------
// Whose settings the last scan was made with.

/** A store the test reads and writes behind the sessions' backs, versioned like the real one. */
function heldStore(on: Parameters<TestBody>[1], initial: Record<string, unknown>) {
  const held: Record<string, { value: unknown; version: number }> = {}
  for (const [key, value] of Object.entries(initial)) held[key] = { value, version: 1 }
  on('store.get', (_, e) => ({ value: held[e.key]?.value, version: held[e.key]?.version ?? 0 }))
  on('store.set', (_, e) => {
    const version = held[e.key]?.version ?? 0
    const isSet = e.ifVersion === undefined || e.ifVersion === version
    if (isSet) held[e.key] = { value: e.value, version: version + 1 }
    return { value: e.ifVersion === undefined ? undefined : { isSet, version: version + 1 } }
  })
  return held
}

test('a scan made once the wait has passed leaves its own settings for the next session', { options: { prScope: 'all' } }, async ($, on) => {
  const mine = scanSignature(settingsFrom({ prScope: 'all' }))
  // A second ago a session set like this one scanned: there is nothing to do yet.
  const held = heldStore(on, left(SHARED, NOW - 1_000, { prScope: 'all' }))
  const host = newHost({ store: null })
  const clock = await start($, on, [], host)
  await clock.settle()
  expect(openCalls(host)).toBe(0)

  // A session set otherwise leaves its settings in between: this one's next scan, due
  // by the clock alone, says again whose settings the result was made with.
  held['scan-settings'] = { value: "another session's", version: 2 }
  await clock.advance(60_000)
  await until(() => openCalls(host) > 0)
  expect(openCalls(host)).toBe(1)
  expect(held['scan-settings']?.value).toBe(mine)
})

/** The session the mod runs in, as get_session spells it: list_sessions leaves it out. */
const SELF = {
  sessionId: 'local_me',
  title: 'Asks here',
  cwd: `${ROOT}\\repoA`,
  branch: 'feat/open',
  prNumber: 12,
  state: 'working',
  link: 'claude://claude.ai/epitaxy/local_me',
}

const WRAP_UP = 'mcp__ccd_turn__wrap_up'
const MINE = 'question:local_me'

type Dollar = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

/** Who sends a prompt: the person, whatever they type it in, or something else. */
const PERSON = ['composer', 'sdk', 'bridge', 'unclassified', 'auto-continuation', 'slack-ping', 'channel'] as const
const NOT_THE_PERSON = [
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'projects-relay',
  'coordinator',
  'observer',
  'observer-activity',
  'plugin',
] as const
type Kind = (typeof PERSON)[number] | (typeof NOT_THE_PERSON)[number]

/** The engine beneath a turn: the tool answers `result`, a prompt enters, a turn starts. */
function fakeTurns(on: On, result: Record<string, unknown> = { result: 'Shown' }, dropped = false) {
  on('tool.call', () => result as never)
  on('prompt.submit', (_, e) => (dropped ? { drop: 'no' } : { text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
}

const wrapUp = ($: Dollar, args: Record<string, unknown>) => $.tool.call({ tool: WRAP_UP, ...args } as never)

const say = ($: Dollar, kind: Kind, more: Record<string, unknown> = {}) =>
  $.prompt.submit({ text: 'Yes', wait: false, origin: { kind }, ...more } as never)

/** A session with nothing to do with the questions: the pill is always drawn, so a missing yellow is seen. */
const OTHER = { sessionId: 'other', title: 'Other', state: 'unread' }

type Clock = { advance: (ms: number) => Promise<unknown> }

/** The figure of the counter drawn in `color` at the next poll, '' when it is not drawn. */
async function figure($: Dollar, clock: Clock, color: string) {
  await clock.advance(5_000)
  await tick()
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  const drawn = await colored(ui, 1)
  await ui.unmount()
  return String(drawn.find(([, drawnIn]) => drawnIn === color)?.[0] ?? '')
}

const yellow = ($: Dollar, clock: Clock) => figure($, clock, 'warning')
const blue = ($: Dollar, clock: Clock) => figure($, clock, 'suggestion')

const held = (title: string, id: string) => ({ title, cwd: `${ROOT}\\repoB`, link: `claude://claude.ai/epitaxy/${id}` })

test('a session that ended its turn on a question counts as waiting, read or not', async ($, on) => {
  const row = (id: string, state: string) => ({ sessionId: id, title: id, cwd: '', state, link: '' })
  const rows = [row('read', 'idle'), row('new', 'unread'), row('busy', 'working'), row('dot', 'needs_input'), row('other', 'unread')]
  const asked = ['read', 'new', 'busy', 'dot', 'gone']
  const store = Object.fromEntries(asked.map(id => [`question:${id}`, held(id, id)]))
  await start($, on, rows, newHost({ quiet: true, store }))

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // Each is counted once: `dot` was yellow already, `gone` is no session of the list.
  expect(await texts(ui, 2)).toEqual(['● 4', '● 1'])
  expect(await listOf(ui, ['● 4', '● 1'], 0, 4)).toEqual(['Waiting for an answer', 'read', 'new', 'busy', 'dot'])
  await ui.unmount()
})

test('an archived session is not counted, whatever it asked', async ($, on) => {
  const rows = [{ sessionId: 'old', title: 'Old', state: 'idle', isArchived: true }, { state: 'unread' }]
  await start($, on, rows, newHost({ quiet: true, store: { 'question:old': held('Old', 'old') } }))
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await texts(ui, 1)).toEqual(['● 1'])
  await ui.unmount()
})

test('with the waiting counter off, a session that asked keeps its own dot', { options: { showWaiting: false } }, async ($, on) => {
  const rows = [{ sessionId: 'new', title: 'New', state: 'unread' }]
  await start($, on, rows, newHost({ quiet: true, store: { 'question:new': held('New', 'new') } }))
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await colored(ui, 1)).toEqual([['● 1', 'suggestion']])
  await ui.unmount()
})

test('a question asked at the end of a turn is left for the other sessions, and counted here too', async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, self: SELF })
  const clock = await start($, on, [{ sessionId: 'x', title: 'X', state: 'needs_input' }], host)
  expect(await yellow($, clock)).toBe('● 1')
  // With no question held, the session has no need to know which one it is.
  expect(host.selfCalls).toEqual([])

  await wrapUp($, { ask: 'Install it?', recap: 'Done.' })
  expect(host.selfCalls).toEqual(['{"session_id":"self"}'])
  expect(await yellow($, clock)).toBe('● 2')

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['● 2'], 0, 2)).toEqual(['Waiting for an answer', 'X', 'repoA Asks here'])
  await ui.pointer({ type: 'move', x: 1, y: 2 })
  await ui.pointer({ type: 'down', x: 1, y: 2, button: 'left' })
  await until(() => host.opened.length > 0)
  expect(host.opened).toEqual([SELF.link])
  await ui.unmount()
})

test("the session's own question is counted once if the list ever names it", async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER, SELF], newHost({ quiet: true, self: SELF }))
  await wrapUp($, { ask: 'Install it?' })
  expect(await yellow($, clock)).toBe('● 1')
})

test('a turn that ends on no question leaves none', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF, store: { [MINE]: held('Asks here', 'local_me') } }))
  // Known again after a reload of the mod, from what the store holds.
  expect(await yellow($, clock)).toBe('● 1')
  for (const args of [{ recap: 'Done.' }, { ask: '  ' }, { ask: 3 }]) {
    await wrapUp($, { ask: 'Install it?' })
    expect(await yellow($, clock)).toBe('● 1')
    await wrapUp($, args)
    expect(await yellow($, clock)).toBe('')
  }
})

for (const [name, result] of [
  ['refused', { deny: 'no' }],
  ['failed', { result: 'bad input', isError: true }],
] as const) {
  test(`a wrap-up that was ${name} asks nothing`, async ($, on) => {
    fakeTurns(on, result)
    const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
    await wrapUp($, { ask: 'Install it?' })
    expect(await yellow($, clock)).toBe('')
  })
}

test("another tool, or a subagent's wrap-up, asks nothing", async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
  await $.tool.call({ tool: 'mcp__other__wrap_up', ask: 'Install it?' } as never)
  await wrapUp($, { ask: 'Install it?', agentId: 'a1' })
  expect(await yellow($, clock)).toBe('')
})

test('a session the app cannot name leaves no question, and its wrap-up still answers', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true }))
  expect(await wrapUp($, { ask: 'Install it?' })).toEqual(expect.objectContaining({ result: 'Shown' }))
  expect(await yellow($, clock)).toBe('')
})

for (const kind of PERSON) {
  test(`a prompt of mine (${kind}) answers the question`, async ($, on) => {
    fakeTurns(on)
    const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
    await wrapUp($, { ask: 'Install it?' })
    expect(await yellow($, clock)).toBe('● 1')
    await say($, kind)
    expect(await yellow($, clock)).toBe('')
  })
}

for (const kind of NOT_THE_PERSON) {
  test(`a prompt that is not mine (${kind}) leaves the question waiting`, async ($, on) => {
    fakeTurns(on)
    const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
    await wrapUp($, { ask: 'Install it?' })
    await say($, kind)
    await $.turn.start({ text: 'Yes', turnId: 't2' })
    expect(await yellow($, clock)).toBe('● 1')
  })
}

test('a prompt the person does not see leaves the question waiting', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
  await wrapUp($, { ask: 'Install it?' })
  await say($, 'unclassified', { isMeta: true })
  expect(await yellow($, clock)).toBe('● 1')
})

test('a prompt that did not enter leaves the question waiting', async ($, on) => {
  fakeTurns(on, undefined, true)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
  await wrapUp($, { ask: 'Install it?' })
  await say($, 'composer')
  expect(await yellow($, clock)).toBe('● 1')
})

test('a prompt typed before the question was asked answers it when its own turn starts', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
  await say($, 'composer', { text: 'And the icon?', turnId: 't1' })
  await wrapUp($, { ask: 'Install it?' })
  // Neither a subagent's turn nor a notification's is that prompt's.
  await $.turn.start({ text: 'And the icon?', turnId: 'a', agentId: 'a1' })
  await $.turn.start({ text: 'A task said: And the icon?', turnId: 't2' })
  expect(await yellow($, clock)).toBe('● 1')
  // Prompts typed during one turn may start the next one together.
  await $.turn.start({ text: 'And the icon?\nAnd its color?', turnId: 't3' })
  expect(await yellow($, clock)).toBe('')

  // It answered once: the question of its own turn waits, whatever starts next.
  await wrapUp($, { ask: 'Keep it?' })
  await $.turn.start({ text: 'And the icon?', turnId: 't4' })
  expect(await yellow($, clock)).toBe('● 1')
})

test('a prompt that started its own turn answers no later question', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: SELF }))
  await say($, 'composer')
  await wrapUp($, { ask: 'Install it?' })
  await $.turn.start({ text: 'Yes', turnId: 't2' })
  expect(await yellow($, clock)).toBe('● 1')
})

test('a question is taken back by a session the app could not name until then', async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, store: { [MINE]: held('Asks here', 'local_me') } })
  const clock = await start($, on, [OTHER], host)
  // Held, but whose it is cannot be told yet.
  expect(await yellow($, clock)).toBe('')
  host.self = SELF
  await say($, 'composer')
  expect(await yellow($, clock)).toBe('')
})

test('a session the app gives no title is listed as untitled', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: { sessionId: 'local_me' } }))
  await wrapUp($, { ask: 'Install it?' })
  expect(await yellow($, clock)).toBe('● 1')
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['● 1', '● 1'], 0, 1)).toEqual(['Waiting for an answer', 'untitled'])
  await ui.unmount()
})

test('an answer that names no session leaves no question', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: { title: 'No id' } }))
  await wrapUp($, { ask: 'Install it?' })
  expect(await yellow($, clock)).toBe('')
})

const DONE = 'finished:local_me'

/** A split pane as get_window_layout spells it; one that holds no session has no id. */
const pane = (id: string, focused = false) => ({ kind: id ? 'session' : 'page', ...(id ? { session_id: id } : {}), focused })

/** The app's windows: the main one's panes, then those of each pop-out window. */
const windows = (main: unknown[], ...popouts: unknown[][]) => ({
  main_window: { tab: 'code', panes: main },
  popout_windows: { sessions: [], windows: popouts.map(panes => ({ panes })) },
})

/** This session beside another, which is the one the person is in. */
const ASIDE = windows([pane('x', true), pane('local_me')])
/** The same two, the person in this one. */
const HERE = windows([pane('x'), pane('local_me', true)])

/** A session the pill always draws, so a missing blue is seen. */
const WAITS = { sessionId: 'w', title: 'Waits', state: 'needs_input' }
const IDLE = { ...SELF, state: 'idle' }

const finish = ($: Dollar, more: Record<string, unknown> = {}) =>
  $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', ...more } as never)

test('a session that finishes in a pane beside the one I am in counts as finished, until I go to it', async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, self: IDLE, layout: ASIDE })
  const clock = await start($, on, [WAITS], host)
  expect(await blue($, clock)).toBe('')
  // With no such session, the windows are not asked for.
  expect(host.layoutCalls).toBe(0)

  await finish($)
  expect(await blue($, clock)).toBe('● 1')
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['● 1', '● 1'], 1, 1)).toEqual(['Finished, not read yet', 'repoA Asks here'])
  await ui.unmount()

  host.layout = HERE
  expect(await blue($, clock)).toBe('')
  // Read once is read for good: going back to the other pane does not bring it back.
  host.layout = ASIDE
  expect(await blue($, clock)).toBe('')
})

for (const [name, layout] of [
  ['in the pane I am in', HERE],
  ['in the pane I am in, in a window of its own', windows([pane('x', true)], [pane('local_me', true), pane('y')])],
  // The app marks such a session unread by itself.
  ['in no pane', windows([pane('x', true), pane('')])],
  ['in windows the app cannot name', undefined],
  ['in windows of another shape', { main_window: { panes: 3 }, popout_windows: null }],
  ['in panes of another shape', { main_window: { panes: [null, 'local_me'] } }],
] as const) {
  test(`a session that finishes ${name} is not counted`, async ($, on) => {
    fakeTurns(on)
    const host = newHost({ quiet: true, self: IDLE, layout })
    const clock = await start($, on, [WAITS], host)
    await finish($)
    host.layout = ASIDE
    expect(await blue($, clock)).toBe('')
  })
}

test('a session that finishes beside another in a pop-out window is counted', async ($, on) => {
  fakeTurns(on)
  const layout = windows([pane('x', true)], [pane('y', true)], [pane('z', true), pane('local_me')])
  const clock = await start($, on, [WAITS], newHost({ quiet: true, self: IDLE, layout }))
  await finish($)
  expect(await blue($, clock)).toBe('● 1')
})

test('a session that finishes beside another is counted when the app lists no pop-out window', async ($, on) => {
  fakeTurns(on)
  const layout = { main_window: { panes: [pane('x', true), pane('local_me')] }, popout_windows: { sessions: [] } }
  const clock = await start($, on, [WAITS], newHost({ quiet: true, self: IDLE, layout }))
  await finish($)
  expect(await blue($, clock)).toBe('● 1')
})

test('the turn that ends still answers, whatever the app says', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [WAITS], newHost({ quiet: true }))
  expect(await finish($)).toEqual(expect.objectContaining({ text: 'Done.' }))
  expect(await blue($, clock)).toBe('')
})

test("a subagent's end finishes nothing", async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [WAITS], newHost({ quiet: true, self: IDLE, layout: ASIDE }))
  await finish($, { agentId: 'a1' })
  expect(await blue($, clock)).toBe('')
})

test('a prompt of mine reads the session, one that is not mine does not', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [WAITS], newHost({ quiet: true, self: IDLE, layout: ASIDE }))
  await finish($)
  await say($, 'task-notification')
  expect(await blue($, clock)).toBe('● 1')
  await say($, 'composer')
  expect(await blue($, clock)).toBe('')
})

test('a session I am in when its next turn ends is no longer counted', async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, self: IDLE, layout: ASIDE })
  const clock = await start($, on, [WAITS], host)
  await finish($)
  host.layout = HERE
  await finish($)
  host.layout = ASIDE
  expect(await blue($, clock)).toBe('')
})

test('a session that finished on a question waits, and is not counted twice', async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [OTHER], newHost({ quiet: true, self: IDLE, layout: ASIDE }))
  await wrapUp($, { ask: 'Install it?' })
  await finish($)
  expect(await yellow($, clock)).toBe('● 1')
  expect(await blue($, clock)).toBe('● 1')
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  expect(await listOf(ui, ['● 1', '● 1'], 1, 1)).toEqual(['Finished, not read yet', 'Other'])
  await ui.unmount()
})

test('a session that finished and works again in the background is not counted as finished', async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, self: SELF, layout: ASIDE })
  const clock = await start($, on, [WAITS], host)
  await finish($)
  expect(await blue($, clock)).toBe('')
  // The work over, nobody has looked at it yet.
  host.self = IDLE
  expect(await blue($, clock)).toBe('● 1')
})

test('a session the app no longer describes costs the other counters nothing', async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, self: IDLE, layout: ASIDE })
  const clock = await start($, on, [WAITS], host)
  await finish($)
  expect(await blue($, clock)).toBe('● 1')
  host.self = undefined
  expect(await blue($, clock)).toBe('')
  expect(await yellow($, clock)).toBe('● 1')
})

test('the sessions that finished in a pane are counted from every other one', async ($, on) => {
  const row = (id: string, state: string) => ({ sessionId: id, title: id, cwd: '', state, link: '' })
  const rows = [row('seen', 'idle'), row('dot', 'unread'), row('busy', 'working'), row('lost', 'failed'), row('in', 'idle'), row('never', 'idle')]
  const store = Object.fromEntries(['seen', 'dot', 'busy', 'lost', 'in', 'gone'].map(id => [`finished:${id}`, true]))
  const layout = windows([pane('in', true), pane('seen')])
  await start($, on, rows, newHost({ quiet: true, self: IDLE, store, layout }))
  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  // `busy` works, `lost` failed, I am in `in`, `never` left nothing, `gone` is not listed.
  expect(await texts(ui, 2)).toEqual(['● 2', '● 1'])
  expect(await listOf(ui, ['● 2', '● 1'], 0, 2)).toEqual(['Finished, not read yet', 'seen', 'dot'])
  await ui.unmount()
})

test('a session of no list that finished costs no look at the windows', async ($, on) => {
  const host = newHost({ quiet: true, self: IDLE, store: { 'finished:gone': true }, layout: ASIDE })
  const clock = await start($, on, [WAITS], host)
  expect(await blue($, clock)).toBe('')
  expect(host.layoutCalls).toBe(0)
})

test('windows that cannot be read leave a finished session counted', async ($, on) => {
  const clock = await start($, on, [WAITS], newHost({ quiet: true, self: IDLE, store: { [DONE]: true } }))
  expect(await blue($, clock)).toBe('● 1')
})

test('with the finished counter off, the windows are never asked for', { options: { showUnread: false } }, async ($, on) => {
  fakeTurns(on)
  const host = newHost({ quiet: true, self: IDLE, store: { [DONE]: true }, layout: ASIDE })
  const clock = await start($, on, [WAITS], host)
  await finish($)
  expect(await blue($, clock)).toBe('')
  expect(host.layoutCalls).toBe(0)
})

test('with the waiting counter off, a session that asked and finished counts as finished', { options: { showWaiting: false } }, async ($, on) => {
  fakeTurns(on)
  const clock = await start($, on, [{ state: 'working' }], newHost({ quiet: true, self: IDLE, layout: ASIDE }))
  await wrapUp($, { ask: 'Install it?' })
  await finish($)
  expect(await blue($, clock)).toBe('● 1')
})

/** What the app is asked for to open a session in a pane of its own. */
const beside = (id: string) => ({ session_id: id, target: 'split' })

for (const [name, press] of [
  ['a middle click', { button: 'middle' }],
  ['a click with Ctrl held', { button: 'left', ctrl: true }],
] as const) {
  test(`${name} on a line opens its session in a pane of its own, in place of no other`, async ($, on) => {
    const host = newHost({ layout: HERE })
    await start($, on, LINKED, host)

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await texts(ui, 2)
    await ui.pointer({ type: 'move', x: 1, y: 0 })
    await texts(ui, 4)
    await ui.pointer({ type: 'down', x: 3, y: 1, ...press })
    await ui.pointer({ type: 'up', x: 3, y: 1, ...press })

    await until(() => host.splits.length + host.opened.length > 0)
    for (let i = 0; i < 20; i++) await tick()
    expect(host.splits).toEqual([beside('local_s6')])
    expect(host.opened).toEqual([])
    expect(host.toasts).toEqual([])
    await ui.unmount()
  })

  test(`${name} on a counter tied to one session opens it in a pane of its own`, async ($, on) => {
    const host = newHost({ layout: HERE })
    await start($, on, LINKED, host)

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await texts(ui, 2)
    await ui.pointer({ type: 'down', x: 5, y: 0, ...press })

    await until(() => host.splits.length + host.opened.length > 0)
    expect(host.splits).toEqual([beside('local_s1')])
    expect(host.opened).toEqual([])
    await ui.unmount()
  })
}

test('a plain click asks for no pane, and a right click opens nothing', async ($, on) => {
  const host = newHost({ layout: HERE })
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'right' })
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'right', ctrl: true })
  for (let i = 0; i < 20; i++) await tick()
  expect(host.opened).toEqual([])
  // The right click lit the counter and opened its list, which moved the counters down.
  await ui.pointer({ type: 'leave', x: 0, y: 0 })
  await settled(ui, ['⋎ 1', '↑ 1'])
  await ui.pointer({ type: 'down', x: 5, y: 0, button: 'left' })
  await until(() => host.opened.length > 0)
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s1'])
  expect(host.splits).toEqual([])
  await ui.unmount()
})

test('a session already in the grid is gone to, and not opened a second time', async ($, on) => {
  const host = newHost({ layout: windows([pane('local_me', true), pane('local_s1')]) })
  await start($, on, LINKED, host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.post({ open: 'local_s1', beside: true })
  await until(() => host.splits.length + host.opened.length > 0)
  // The app's link goes to the pane that shows the session.
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s1'])
  expect(host.splits).toEqual([])
  await ui.unmount()
})

for (const [name, layout] of [
  ['in a pop-out window alone', windows([pane('local_me', true)], [pane('local_s1')])],
  ['who knows where, the app not saying', undefined],
] as const) {
  test(`a session shown ${name} gets a pane in the grid`, async ($, on) => {
    const host = newHost({ layout })
    await start($, on, LINKED, host)

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await texts(ui, 2)
    await ui.post({ open: 'local_s1', beside: true })
    await until(() => host.splits.length + host.opened.length > 0)
    expect(host.splits).toEqual([beside('local_s1')])
    expect(host.opened).toEqual([])
    await ui.unmount()
  })
}

test('only a session the app listed gets a pane, with a link or without', async ($, on) => {
  const host = newHost({ layout: HERE })
  await start($, on, [{ ...LINKED[0], link: '' }, LINKED[4]], host)

  const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
  await texts(ui, 2)
  await ui.post({ open: 'local_nobody', beside: true })
  // A post that does not say where is a plain click.
  await ui.post({ open: 'local_s6', beside: 'yes' })
  // The organization turned links off: a pane needs none.
  await ui.post({ open: 'local_s1', beside: true })
  await until(() => host.splits.length > 0 && host.opened.length > 0)
  expect(host.splits).toEqual([beside('local_s1')])
  expect(host.opened).toEqual(['claude://claude.ai/epitaxy/local_s6'])
  await ui.unmount()
})

for (const [split, options, said] of [
  ['refused', {}, 'The app did not open this session in the grid. Drag it there from the sidebar.'],
  ['fails', { language: 'fr' }, "L'app n'a pas ouvert cette session dans la grille. Glissez-la depuis la barre latérale."],
] as const) {
  test(`a pane the app ${split === 'fails' ? 'cannot be asked for' : 'refuses'} is said, and no session is replaced`, { options }, async ($, on) => {
    const host = newHost({ layout: HERE, split })
    await start($, on, LINKED, host)

    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await texts(ui, 2)
    await ui.post({ open: 'local_s1', beside: true })
    await until(() => host.toasts.length > 0)
    expect(host.toasts).toEqual([said])
    expect(host.splits.length).toBe(1)
    expect(host.opened).toEqual([])
    await ui.unmount()
  })
}

test('a middle click scrolls no list: neither by an arrow nor by the bar', async ($, on) => {
  const host = newHost({ quiet: true })
  const ui = await long($, on, host)
  const middle = { button: 'middle' } as const
  await ui.pointer({ type: 'down', ...DOWN, ...middle })
  await ui.pointer({ type: 'up', ...DOWN, ...middle })
  expect(await shown(ui)).toEqual(windowFrom(0))
  await ui.pointer({ type: 'down', x: BAR_X, y: 9, ...middle })
  expect(await shown(ui)).toEqual(windowFrom(0))
  expect(host.splits).toEqual([])
  await ui.unmount()
})

/** What each click on a counter tied to one session does, by the settings. */
const PRESSES = {
  plain: { button: 'left' },
  ctrl: { button: 'left', ctrl: true },
  alt: { button: 'left', alt: true },
  shift: { button: 'left', shift: true },
  middle: { button: 'middle' },
} as const
type Did = Record<keyof typeof PRESSES, 'replace' | 'beside' | 'nothing'>

for (const [name, options, want] of [
  ['as they come', {}, { plain: 'replace', ctrl: 'beside', alt: 'replace', shift: 'replace', middle: 'beside' }],
  ['a plain click set to beside', { clickOpens: 'beside' }, { plain: 'beside', ctrl: 'replace', alt: 'beside', shift: 'beside', middle: 'beside' }],
  ['Alt as the other key', { otherClickKey: 'alt' }, { plain: 'replace', ctrl: 'replace', alt: 'beside', shift: 'replace', middle: 'beside' }],
  [
    'Shift as the other key, a plain click set to beside',
    { clickOpens: 'beside', otherClickKey: 'shift' },
    { plain: 'beside', ctrl: 'beside', alt: 'beside', shift: 'replace', middle: 'beside' },
  ],
  [
    'no other key, the middle button off',
    { otherClickKey: 'none', middleClickOpens: 'none' },
    { plain: 'replace', ctrl: 'replace', alt: 'replace', shift: 'replace', middle: 'nothing' },
  ],
  ['the middle button set to replace', { middleClickOpens: 'replace' }, { plain: 'replace', ctrl: 'beside', alt: 'replace', shift: 'replace', middle: 'replace' }],
] as [string, PluginOptions, Did][]) {
  test(`what each click does, ${name}`, { options }, async ($, on) => {
    const host = newHost({ layout: HERE })
    await start($, on, LINKED, host)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    const did: Partial<Did> = {}
    for (const key of Object.keys(PRESSES) as (keyof Did)[]) {
      await ui.pointer({ type: 'leave', x: 0, y: 0 })
      await settled(ui, ['⋎ 1', '↑ 1'])
      host.splits = []
      host.opened = []
      await ui.pointer({ type: 'down', x: 5, y: 0, ...PRESSES[key] })
      for (let i = 0; i < 25 && host.splits.length + host.opened.length === 0; i++) await tick()
      did[key] = host.splits.length > 0 ? 'beside' : host.opened.length > 0 ? 'replace' : 'nothing'
    }
    expect(did).toEqual(want)
    await ui.unmount()
  })
}
