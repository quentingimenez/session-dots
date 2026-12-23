// What the pill draws and where the pointer lands on it: plain functions shared by
// the hooks module, the Client module that draws the pill, and the tests.

import type { BranchRef, PrRef, SessionRef } from '../types'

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

export type PillProps = { items: PillItem[] }

/** The counter whose list is open, and the line of that list under the pointer. */
export type PillState = { hovered: string | null; row?: number | null }

/** Cells between two counters. */
export const GAP = 1
/** Cells of padding each side of the hover list. */
export const LIST_PAD = 1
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

/** The hover list shown for `hovered`, or null: its title, then its entries. */
export function listFor(items: readonly PillItem[], hovered: string | null) {
  const item = items.find(it => it.key === hovered)
  if (!item || item.entries.length === 0) return null
  const width = Math.max(cells(item.title), ...item.entries.map(e => cells(e.label))) + 2 * LIST_PAD
  return { title: item.title, entries: item.entries, width }
}

export type Layout = {
  /** The region's width: the widest of the list and the pill. */
  width: number
  /** The pill's row: below the list's title and entries, or 0. */
  pillY: number
  list: ReturnType<typeof listFor>
}

export function layout(props: PillProps, hovered: string | null): Layout {
  const list = listFor(props.items, hovered)
  const width = Math.max(pillWidth(props.items), list?.width ?? 0)
  return { width, pillY: list ? 1 + list.entries.length : 0, list }
}

export type Hit = { kind: 'item'; item: PillItem } | { kind: 'entry'; entry: Entry } | { kind: 'blank' } | null

/** What lies under cell (x, y) of the region, everything right-aligned in it. */
export function hit(props: PillProps, hovered: string | null, x: number, y: number): Hit {
  const { width, pillY, list } = layout(props, hovered)
  if (list && y >= 1 && y < pillY) {
    const left = width - list.width
    const entry = list.entries[y - 1]
    if (entry && x >= left && x < width) return { kind: 'entry', entry }
    return null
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
export function pressTarget(props: PillProps, hovered: string | null, x: number, y: number) {
  const h = hit(props, hovered, x, y)
  if (h?.kind === 'entry') return h.entry.sessionId || null
  // A counter tied to one session alone opens it directly.
  if (h?.kind === 'item') {
    const ids = [...new Set(h.item.entries.map(e => e.sessionId).filter(Boolean))]
    return ids.length === 1 ? ids[0] : null
  }
  return null
}

/** What the hover becomes once the pointer moves to (x, y). */
export function nextHover(props: PillProps, hovered: string | null, x: number, y: number) {
  const h = hit(props, hovered, x, y)
  if (h?.kind === 'item') return h.item.entries.length > 0 ? h.item.key : null
  // On a line of the list or the blank between two counters, the open list stays.
  if (h?.kind === 'entry' || h?.kind === 'blank') return hovered
  // Between the list and the pill the list stays; elsewhere on the pill's row it goes.
  return y === layout(props, hovered).pillY ? null : hovered
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/** The repository under `root` a session's folder is in, as spelled there, or ''. */
export function repoOf(cwd: string, root: string) {
  const c = cwd.replace(/\\/g, '/')
  const r = norm(root)
  if (!c.toLowerCase().startsWith(`${r}/`)) return ''
  return c.slice(r.length + 1).split('/')[0] ?? ''
}

/**
 * The sessions of `repo` working on `head`: a worktree session on that branch, or a
 * session whose PR is `prNumber`. A session in the repository's own folder carries no
 * branch, and whatever is checked out there says nothing of which session made it:
 * such a session is tied by its PR number alone.
 */
function sessionsOn(rows: readonly SessionRef[], root: string, repo: string, head: string, prNumber = 0) {
  return rows.filter(row => {
    if (repoOf(row.cwd, root).toLowerCase() !== repo.toLowerCase()) return false
    if (prNumber > 0 && row.prNumber === prNumber) return true
    return row.branch !== '' && row.branch === head
  })
}

/**
 * The entries of the branches with work not on main and no open PR: tied by worktree
 * branch alone. A repository whose scan failed is counted nowhere, so it is named here
 * instead of vanishing without a word.
 */
export function branchEntries(
  branches: readonly BranchRef[],
  rows: readonly SessionRef[],
  root: string,
  failedRepos: readonly string[] = [],
): Entry[] {
  const found = branches.flatMap(b => {
    const name = `${b.repo}/${b.name}`
    const on = sessionsOn(rows, root, b.repo, b.name)
    if (on.length === 0) return [{ label: clip(`${name} · aucune session`), sessionId: '' }]
    return on.map(s => ({ label: clip(`${name} · ${s.title}`), sessionId: s.id }))
  })
  return [...found, ...failedRepos.map(repo => ({ label: clip(`${repo} · scan impossible`), sessionId: '' }))]
}

export function prEntries(prs: readonly PrRef[], rows: readonly SessionRef[], root: string): Entry[] {
  return prs.flatMap(pr => {
    const name = `${pr.repo} #${pr.number}`
    const found = sessionsOn(rows, root, pr.repo, pr.head, pr.number)
    if (found.length === 0) return [{ label: clip(`${name} ${pr.title} · aucune session`), sessionId: '' }]
    return found.map(s => ({ label: clip(`${name} · ${s.title}`), sessionId: s.id }))
  })
}

/** The entries of the sessions in `state`, each named by its repository when it has one. */
export function stateEntries(rows: readonly SessionRef[], state: string, root: string): Entry[] {
  return rows
    .filter(row => row.state === state)
    .map(row => {
      const repo = repoOf(row.cwd, root)
      const title = row.title || 'sans titre'
      return { label: clip(repo ? `${repo} · ${title}` : title), sessionId: row.id }
    })
}

/** The index of the open list's line under (x, y), or null. */
export function lineAt(props: PillProps, hovered: string | null, x: number, y: number): number | null {
  return hit(props, hovered, x, y)?.kind === 'entry' ? y - 1 : null
}
