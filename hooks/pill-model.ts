// What the pill draws and where the pointer lands on it: plain functions shared by
// the hooks module, the Client module that draws the pill, and the tests.

import type { BranchRef, PrRef, RepoRef, SessionRef } from '../types'
import type { Texts } from './texts'

/** One line of a counter's hover list; `sessionId` '' when it opens nothing. */
export type Entry = { label: string; sessionId: string }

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
/** The longest label a hover list draws. */
export const MAX_LABEL = 70

/** Cells a string takes, one per code point. */
export const cells = (s: string) => [...s].length

export function clip(s: string, max = MAX_LABEL) {
  const chars = [...s]
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

export function pillWidth(items: readonly PillItem[]) {
  return items.reduce((w, it) => w + cells(it.text), 0) + GAP * Math.max(0, items.length - 1)
}

const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), max)

/** The scroll bar of a cut list, in rows from the first line: a thumb in a track of `size` rows. */
export type Bar = { thumb: number; size: number }

export type List = {
  title: string
  /** The entries in view. */
  entries: Entry[]
  width: number
  /** Entries scrolled away above and below. */
  above: number
  below: number
  /** The region's row of the first entry in view. */
  first: number
  /** Null for a list that fits whole. */
  bar: Bar | null
}

/**
 * The hover list shown for `state`, or null: its title, then its entries. One with more
 * entries than `rows` holds is cut to a window between two arrow rows, with a bar.
 */
export function listFor(props: PillProps, state: PillState): List | null {
  const item = props.items.find(it => it.key === state.hovered)
  if (!item || item.entries.length === 0) return null
  const all = item.entries
  const width = Math.max(cells(item.title), ...all.map(e => cells(e.label))) + 2 * LIST_PAD
  // The title and the pill take a row each.
  const room = Math.floor(props.rows) - 2
  if (all.length <= room) return { title: item.title, entries: all, width, above: 0, below: 0, first: 1, bar: null }
  const size = Math.max(1, room - 2)
  const last = all.length - size
  const above = clamp(state.top ?? 0, last)
  const thumb = Math.max(1, Math.round((size * size) / all.length))
  return {
    title: item.title,
    entries: all.slice(above, above + size),
    width: width + BAR,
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
  return { width, pillY: list ? list.first + list.entries.length + (list.bar ? 1 : 0) : 0, list }
}

export type Hit =
  | { kind: 'item'; item: PillItem }
  | { kind: 'entry'; entry: Entry }
  /** An arrow, and what a press on it scrolls away above: a page more or less. */
  | { kind: 'arrow'; top: number }
  /** The bar: how far down from the top of its thumb the row starts, and the thumb's rows. */
  | { kind: 'bar'; at: number; size: number }
  | { kind: 'blank' }
  | null

/** What lies under cell (x, y) of the region, everything right-aligned in it. */
export function hit(props: PillProps, state: PillState, x: number, y: number): Hit {
  const { width, pillY, list } = layout(props, state)
  if (list && y >= 1 && y < pillY) {
    if (x < width - list.width || x >= width) return null
    const { above, below, bar, entries, first } = list
    if (y < first) return { kind: 'arrow', top: Math.max(0, above - entries.length) }
    const entry = entries[y - first]
    if (!entry) return { kind: 'arrow', top: above + Math.min(below, entries.length) }
    if (bar && x >= width - BAR) return { kind: 'bar', at: y - first - bar.thumb, size: bar.size }
    return { kind: 'entry', entry }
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
  const travel = list.entries.length - list.bar.size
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
    const name = `${b.repo}/${b.name}`
    const on = sessionsOn(rows, places, b, b.name)
    if (on.length === 0) return [{ label: clip(`${name} · ${texts.noSession}`), sessionId: '' }]
    return on.map(s => ({ label: clip(`${name} · ${s.title}`), sessionId: s.id }))
  })
}

/**
 * The entries of the repositories whose scan failed: counted nowhere, they are named
 * instead of vanishing without a word.
 */
export function failedEntries(failedRepos: readonly string[], texts: Texts): Entry[] {
  return failedRepos.map(repo => ({ label: clip(`${repo} · ${texts.scanFailed}`), sessionId: '' }))
}

export function prEntries(prs: readonly PrRef[], rows: readonly SessionRef[], places: Places, texts: Texts): Entry[] {
  return prs.flatMap(pr => {
    const name = `${pr.repo} #${pr.number}`
    const found = sessionsOn(rows, places, pr, pr.head, pr.number)
    if (found.length === 0) return [{ label: clip(`${name} ${pr.title} · ${texts.noSession}`), sessionId: '' }]
    return found.map(s => ({ label: clip(`${name} · ${s.title}`), sessionId: s.id }))
  })
}

/** The entries of the sessions in `state`, each named by its repository when it has one. */
export function stateEntries(rows: readonly SessionRef[], state: string, places: Places, texts: Texts): Entry[] {
  return rows
    .filter(row => row.state === state)
    .map(row => {
      const repo = repoAt(row.cwd, places)?.name ?? ''
      const title = row.title || texts.untitled
      return { label: clip(repo ? `${repo} · ${title}` : title), sessionId: row.id }
    })
}
