// What the pill draws and where the pointer lands on it: plain functions shared by
// the hooks module, the Client module that draws the pill, and the tests.

import type { BranchRef, PrRef, RepoRef, SessionRef } from '../types'
import type { Clicks, ListLayout, OtherKey } from './settings'
import type { Texts } from './texts'

/** One line of a counter's hover list. */
export type Entry = {
  /** The repository it is about, '' for none, and the color that repository is drawn in. */
  repo: string
  color: string
  /** What the line names, '' for a repository that could not be scanned, and what is said of it. */
  name: string
  detail: string
  /** '' when the line opens nothing. */
  sessionId: string
}

/** One counter of the pill; `entries` empty for a counter with no hover list. */
export type PillItem = {
  key: string
  color: string
  text: string
  isDim: boolean
  title: string
  entries: Entry[]
}

/** The counters, and the two backgrounds of a hover list: its own and that of its line under the pointer. */
export type PillProps = {
  items: PillItem[]
  /** Rows there are for the pill and its list above the prompt. */
  rows: number
  clicks: Clicks
  listLayout: ListLayout
  listBackground: string
  listHighlight: string
}

/** The counter whose list is open, and what the pointer does in that list. */
export type PillState = {
  hovered: string | null
  /** The row of the region under the pointer, when it is a line or an arrow of the list. */
  row?: number | null
  /** How many entries are scrolled away above. */
  top?: number
  /** While the bar is held: rows from the top of its thumb down to the pointer. */
  grab?: number | null
}

/** No list open. */
export const CLOSED: PillState = { hovered: null, row: null, top: 0, grab: null }

/** Cells between two counters. */
export const GAP = 1
/** Cells of padding each side of the hover list. */
export const LIST_PAD = 1
/** Cells of the scroll bar, at the right of a list that is cut. */
export const BAR = 2
/** The widest a hover list gets, its padding and its bar aside: what is longer is cut. */
export const MAX_LINE = 70
/** The widest the column of the repositories gets, and the blank cells after it. */
export const MAX_REPO = 24
export const REPO_GAP = 2
/** Cells a line is set in under the heading of its repository. */
export const INDENT = 2

/** Cells a string takes, one per code point. */
export const cells = (s: string) => [...s].length

/** What a line says beside its repository. */
export const textOf = (entry: Entry) => [entry.name, entry.detail].filter(part => part !== '').join(' · ')

/**
 * The colors that tell repositories apart: keys that follow the person's theme, and of those
 * the ones the desktop app draws light enough to read on a list (4.5 and more, measured on
 * its dark theme; its `…_FOR_SUBAGENTS_ONLY` and `bashBorder` go down to 3).
 */
export const REPO_COLORS = ['warning', 'cyan', 'error', 'success', 'merged', 'suggestion'] as const

/**
 * The color of each repository. It comes from the name, so that it seldom changes as others
 * come and go; a color that served already is left for the next one that served less, so that
 * two repositories share one only when there are more of them than colors.
 */
export function repoColors(names: readonly string[]): Map<string, string> {
  const uses = REPO_COLORS.map(() => 0)
  const colors = new Map<string, string>()
  for (const name of names) {
    if (name === '' || colors.has(name)) continue
    let slot = [...name].reduce((sum, char) => (sum * 31 + (char.codePointAt(0) ?? 0)) % 65_521, 7) % uses.length
    const least = Math.min(...uses)
    while (uses[slot] !== least) slot = (slot + 1) % uses.length
    uses[slot] = least + 1
    colors.set(name, REPO_COLORS[slot] ?? '')
  }
  return colors
}

export function pillWidth(items: readonly PillItem[]) {
  return items.reduce((w, it) => w + cells(it.text), 0) + GAP * Math.max(0, items.length - 1)
}

const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), max)

/** The scroll bar of a cut list, in rows from the first line: a thumb in a track of `size` rows. */
export type Bar = { thumb: number; size: number }

/** A row of the list: an entry, or the heading of the entries of one repository. */
export type Line =
  | { kind: 'entry'; entry: Entry }
  | { kind: 'heading'; repo: string; color: string; count: number }

export type List = {
  title: string
  /** The lines in view. */
  lines: Line[]
  width: number
  /** Cells before the text of an entry: the repositories' column, or what it is set in by. */
  lead: number
  /** Lines scrolled away above and below. */
  above: number
  below: number
  /** The region's row of the first line in view. */
  first: number
  /** Null for a list that fits whole. */
  bar: Bar | null
}

/** What a heading reads. */
export const headingOf = (line: { repo: string; count: number }) => `${line.repo} ${line.count}`

/**
 * The entries under a heading for each repository, in the order the repositories come in.
 * The entries of no repository have no heading: they come first, so as not to read as the
 * last group's.
 */
function grouped(entries: readonly Entry[]): Line[] {
  const groups = new Map<string, Entry[]>([['', []]])
  for (const entry of entries) groups.set(entry.repo, [...(groups.get(entry.repo) ?? []), entry])
  return [...groups].flatMap(([repo, own]) => {
    const lines: Line[] = own.map(entry => ({ kind: 'entry', entry }))
    return repo === '' ? lines : [{ kind: 'heading', repo, color: own[0]?.color ?? '', count: own.length }, ...lines]
  })
}

/**
 * The hover list shown for `state`, or null: its title, then its lines. One with more
 * lines than `rows` holds is cut to a window between two arrow rows, with a bar.
 */
export function listFor(props: PillProps, state: PillState): List | null {
  const item = props.items.find(it => it.key === state.hovered)
  if (!item || item.entries.length === 0) return null
  const isGrouped = props.listLayout === 'groups'
  const all: Line[] = isGrouped ? grouped(item.entries) : item.entries.map(entry => ({ kind: 'entry', entry }))
  const repo = Math.min(MAX_REPO, Math.max(...item.entries.map(entry => cells(entry.repo))))
  const lead = repo === 0 ? 0 : isGrouped ? INDENT : repo + REPO_GAP
  const widths = all.map(line => (line.kind === 'entry' ? lead + cells(textOf(line.entry)) : cells(headingOf(line))))
  const width = Math.min(MAX_LINE, Math.max(cells(item.title), ...widths)) + 2 * LIST_PAD
  // The title and the pill take a row each.
  const room = Math.floor(props.rows) - 2
  if (all.length <= room) return { title: item.title, lines: all, width, lead, above: 0, below: 0, first: 1, bar: null }
  const size = Math.max(1, room - 2)
  const last = all.length - size
  const above = clamp(state.top ?? 0, last)
  const thumb = Math.max(1, Math.round((size * size) / all.length))
  return {
    title: item.title,
    lines: all.slice(above, above + size),
    width: width + BAR,
    lead,
    above,
    below: last - above,
    first: 2,
    bar: { thumb: (above / last) * (size - thumb), size: thumb },
  }
}

export type Layout = {
  /** The region's width: the widest of the list and the pill. */
  width: number
  /** The pill's row: below the list, or 0. */
  pillY: number
  list: List | null
}

export function layout(props: PillProps, state: PillState): Layout {
  const list = listFor(props, state)
  const width = Math.max(pillWidth(props.items), list?.width ?? 0)
  return { width, pillY: list ? list.first + list.lines.length + (list.bar ? 1 : 0) : 0, list }
}

export type Hit =
  | { kind: 'item'; item: PillItem }
  | { kind: 'entry'; entry: Entry }
  /** An arrow, and what a press on it scrolls away above: a page more or less. */
  | { kind: 'arrow'; top: number }
  /** The bar: how far down from the top of its thumb the row starts, and the thumb's rows. */
  | { kind: 'bar'; at: number; size: number }
  /** Where there is nothing to light or open: a heading, or the blank between two counters. */
  | { kind: 'blank' }
  | null

/** What lies under cell (x, y) of the region, everything right-aligned in it. */
export function hit(props: PillProps, state: PillState, x: number, y: number): Hit {
  const { width, pillY, list } = layout(props, state)
  if (list && y >= 1 && y < pillY) {
    if (x < width - list.width || x >= width) return null
    const { above, below, bar, lines, first } = list
    if (y < first) return { kind: 'arrow', top: Math.max(0, above - lines.length) }
    const line = lines[y - first]
    if (!line) return { kind: 'arrow', top: above + Math.min(below, lines.length) }
    if (bar && x >= width - BAR) return { kind: 'bar', at: y - first - bar.thumb, size: bar.size }
    return line.kind === 'entry' ? line : { kind: 'blank' }
  }
  if (y !== pillY) return null
  let left = width - pillWidth(props.items)
  for (const item of props.items) {
    const right = left + cells(item.text)
    if (x >= left && x < right) return { kind: 'item', item }
    // The blank after a counter, before the next one.
    if (x >= right && x < right + GAP && item !== props.items[props.items.length - 1]) return { kind: 'blank' }
    left = right + GAP
  }
  return null
}

/** The session id a press at (x, y) opens, or null. */
export function pressTarget(props: PillProps, state: PillState, x: number, y: number) {
  const h = hit(props, state, x, y)
  if (h?.kind === 'entry') return h.entry.sessionId || null
  // A counter tied to one session alone opens it directly.
  if (h?.kind === 'item') {
    const ids = [...new Set(h.item.entries.map(e => e.sessionId).filter(Boolean))]
    return ids.length === 1 ? ids[0] : null
  }
  return null
}

/** The button pressed, and the keys held with it; 'none' is no key, so never held. */
export type Press = { button?: string } & { [key in OtherKey]?: boolean }

/** Where a press of that button opens a session, by the settings; 'none' when it opens nothing. */
export function opensBy(clicks: Clicks, press: Press): Clicks['middle'] {
  if (press.button === 'middle') return clicks.middle
  if (press.button !== 'left') return 'none'
  if (!press[clicks.key]) return clicks.plain
  return clicks.plain === 'beside' ? 'replace' : 'beside'
}

/** What the pointer's move to (x, y) makes of the state, the bar not being held. */
export function moved(props: PillProps, state: PillState, x: number, y: number): PillState {
  const h = hit(props, state, x, y)
  if (h?.kind === 'item') {
    const hovered = h.item.entries.length > 0 ? h.item.key : null
    return hovered === state.hovered ? { ...state, row: null } : { ...CLOSED, hovered }
  }
  // Elsewhere on the pill's row than a counter or the blank between two, the list goes.
  if (h === null && y === layout(props, state).pillY) return CLOSED
  // The row is read in the list as it stands.
  return { ...state, row: h?.kind === 'entry' || h?.kind === 'arrow' ? y : null }
}

/**
 * What a press at (x, y) makes of the state, `row` being `y` with its part of a row: an arrow
 * moves the list by a page, and the bar is taken by its thumb where it is, or with the
 * thumb's middle brought there.
 */
export function pressed(props: PillProps, state: PillState, x: number, y: number, row: number): PillState {
  const h = hit(props, state, x, y)
  if (h?.kind === 'arrow') return { ...state, top: h.top, row: y }
  if (h?.kind !== 'bar') return state
  const isOnThumb = h.at + row - y >= 0 && h.at + row - y < h.size
  if (isOnThumb) return { ...state, grab: h.at + row - y, row: null }
  return dragged(props, { ...state, grab: h.size / 2 }, row)
}

/** The list with its bar held and the pointer at `row`, a part of a row included. */
export function dragged(props: PillProps, state: PillState, row: number): PillState {
  const list = listFor(props, state)
  // The list got short enough to fit, or went, while its bar was held.
  if (!list?.bar) return { ...state, grab: null }
  const travel = list.lines.length - list.bar.size
  const thumb = clamp(row - list.first - (state.grab ?? 0), travel)
  const top = travel > 0 ? Math.round((thumb / travel) * (list.above + list.below)) : 0
  return { ...state, top, row: null }
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** The repository under `root` a session's folder is in, as spelled there, or ''. */
export function repoOf(cwd: string, root: string) {
  const c = cwd.replace(/\\/g, '/')
  const r = norm(root)
  if (!c.toLowerCase().startsWith(`${r}/`)) return ''
  return c.slice(r.length + 1).split('/')[0] ?? ''
}

/** Where repositories are: those the last scan found, and the code folders it searched. */
export type Places = { repos: readonly RepoRef[]; roots: readonly string[] }

/**
 * The repository a folder is in: the scanned one that holds it, the deepest when
 * several do. A folder in none of them (no scan yet, a value stored before 0.11.0, which
 * lists no repository, or a folder that is no repository) is named as it always was: by
 * its first folder under a code folder.
 */
export function repoAt(cwd: string, places: Places): RepoRef | null {
  const folder = norm(cwd)
  let found: RepoRef | null = null
  for (const repo of places.repos) {
    const path = norm(repo.path)
    if (folder !== path && !folder.startsWith(`${path}/`)) continue
    if (found === null || path.length > norm(found.path).length) found = repo
  }
  if (found !== null) return found
  for (const root of places.roots) {
    const name = repoOf(cwd, root)
    if (name !== '') return { name, path: `${root}/${name}` }
  }
  return null
}

/**
 * The sessions working on `head` in the repository of `ref`: a worktree session on that
 * branch, or a session whose PR is `prNumber`. A session in the repository's own folder
 * carries no branch, and whatever is checked out there says nothing of which session
 * made it: such a session is tied by its PR number alone.
 */
function sessionsOn(
  rows: readonly SessionRef[],
  places: Places,
  ref: { repo: string; path?: string },
  head: string,
  prNumber = 0,
) {
  // A value stored before 0.11.0 names its repository and no folder: the repository was
  // found right under the one code folder of then.
  const path = norm(ref.path ?? `${places.roots[0]}/${ref.repo}`)
  return rows.filter(row => {
    const at = repoAt(row.cwd, places)
    if (at === null || norm(at.path) !== path) return false
    if (prNumber > 0 && row.prNumber === prNumber) return true
    return row.branch !== '' && row.branch === head
  })
}

/** The entries of the branches with work not on the default branch and no open PR: tied by worktree branch alone. */
export function branchEntries(
  branches: readonly BranchRef[],
  rows: readonly SessionRef[],
  places: Places,
  texts: Texts,
): Entry[] {
  return branches.flatMap(b => {
    const line = { repo: b.repo, color: '', name: b.name }
    const on = sessionsOn(rows, places, b, b.name)
    if (on.length === 0) return [{ ...line, detail: texts.noSession, sessionId: '' }]
    return on.map(s => ({ ...line, detail: s.title, sessionId: s.id }))
  })
}

/**
 * The entries of the repositories whose scan failed: counted nowhere, they are named
 * instead of vanishing without a word.
 */
export function failedEntries(failedRepos: readonly string[], texts: Texts): Entry[] {
  return failedRepos.map(repo => ({ repo, color: '', name: '', detail: texts.scanFailed, sessionId: '' }))
}

export function prEntries(prs: readonly PrRef[], rows: readonly SessionRef[], places: Places, texts: Texts): Entry[] {
  return prs.flatMap(pr => {
    const line = { repo: pr.repo, color: '', name: `#${pr.number}` }
    const found = sessionsOn(rows, places, pr, pr.head, pr.number)
    if (found.length === 0) return [{ ...line, name: `${line.name} ${pr.title}`, detail: texts.noSession, sessionId: '' }]
    return found.map(s => ({ ...line, detail: s.title, sessionId: s.id }))
  })
}

/** The entries of the sessions in `state`, each named by its repository when it has one. */
export function stateEntries(rows: readonly SessionRef[], state: string, places: Places, texts: Texts): Entry[] {
  return rows
    .filter(row => row.state === state)
    .map(row => ({
      repo: repoAt(row.cwd, places)?.name ?? '',
      color: '',
      name: row.title || texts.untitled,
      detail: '',
      sessionId: row.id,
    }))
}

/**
 * The counters with each entry in the color of its repository. Only the repositories in the
 * lists take one: the others the scan found would use the colors up, and two in one list
 * would share theirs.
 */
export function painted(items: readonly PillItem[]): PillItem[] {
  const colors = repoColors(items.flatMap(item => item.entries.map(entry => entry.repo)).sort())
  return items.map(item => ({
    ...item,
    entries: item.entries.map(entry => ({ ...entry, color: colors.get(entry.repo) ?? '' })),
  }))
}
