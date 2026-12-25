// The mod's settings as its code uses them, read from the options the manifest's
// `userConfig` declares. Every value is checked here: one the menu let through and the
// code cannot use leaves its default, so no setting can break the pill.

import type { PluginOptions } from 'claude-code'

export type Language = 'en' | 'fr'
/** Whose open pull requests count: mine, everyone's but bots', or everyone's. */
export type PrScope = 'mine' | 'not-bots' | 'all'
/** Which branches count: those with a commit of mine, or all of them. */
export type BranchScope = 'mine' | 'all'
/** The pill's counters, left to right. */
export type Counter = 'waiting' | 'unread' | 'working' | 'branches' | 'prs'
/** How one counter is drawn. */
export type Look = { color: string; glyph: string }

export type Settings = {
  /** The code folders as set: one or more, separated by `;`. */
  codeRoot: string
  /** Levels under a code folder that are searched for repositories. */
  scanDepth: number
  /** Repositories and folders of repositories that are not scanned, in lower case. */
  ignoreRepos: string[]
  prScope: PrScope
  branchScope: BranchScope
  /** Author addresses that are mine besides a repository's `user.email`, in lower case. */
  myEmails: string[]
  /** The shortest wait between two scans. */
  scanSeconds: number
  /** The most `gh` calls the scans may make in an hour; 0 for no limit. */
  ghCallsPerHour: number
  /** The wait between two reads of the session list. */
  pollSeconds: number
  language: Language
  show: Record<Counter, boolean>
  look: Record<Counter, Look>
  /** The hover list's background, and that of its line under the pointer. */
  listBackground: string
  listHighlight: string
}

type Value = PluginOptions[string] | undefined

const DEFAULT_LOOK: Record<Counter, Look> = {
  waiting: { color: '#e5b400', glyph: '●' },
  unread: { color: '#3b82f6', glyph: '●' },
  working: { color: '#9ca3af', glyph: '●' },
  branches: { color: '#a371f7', glyph: '⎇' },
  prs: { color: '#3fb950', glyph: '↑' },
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
/** A key of the person's theme (`warning`, `inverseText`) or a color's name (`red`, `surface-0`). */
const NAME = /^[a-z][a-z0-9-]{0,31}$/i
/** One to four characters, none of them a blank or a control character. */
const GLYPH = /^[^\s\p{Cc}]{1,4}$/u

const trimmed = (value: Value) => (typeof value === 'string' ? value.trim() : '')

function text(value: Value, fallback: string): string {
  return trimmed(value) === '' ? fallback : (value as string)
}

/** A whole number between `min` and `max`; what is no number leaves `fallback`. */
function whole(value: Value, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : trimmed(value) === '' ? Number.NaN : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

function choice<T extends string>(value: Value, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

const flag = (value: Value, fallback: boolean) => (typeof value === 'boolean' ? value : fallback)

/** The entries of a list written with `;` between them, blanks dropped, in lower case. */
function list(value: Value): string[] {
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(';') : []
  return parts.map(part => String(part).trim().toLowerCase()).filter(part => part !== '')
}

/** Repository names as the scan spells them: slashes forward, none at either end. */
function repoNames(value: Value): string[] {
  return list(value)
    .map(name => name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(name => name !== '')
}

function color(value: Value, fallback: string): string {
  const c = trimmed(value)
  return HEX.test(c) || NAME.test(c) ? c : fallback
}

function glyph(value: Value, fallback: string): string {
  const g = trimmed(value)
  return GLYPH.test(g) ? g : fallback
}

export function settingsFrom(options: PluginOptions): Settings {
  const look = (counter: Counter): Look => ({
    color: color(options[`${counter}Color`], DEFAULT_LOOK[counter].color),
    glyph: glyph(options[`${counter}Glyph`], DEFAULT_LOOK[counter].glyph),
  })
  return {
    codeRoot: text(options.codeRoot, '~/code'),
    scanDepth: whole(options.scanDepth, 1, 1, 4),
    ignoreRepos: repoNames(options.ignoreRepos),
    prScope: choice(options.prScope, ['mine', 'not-bots', 'all'], 'mine'),
    branchScope: choice(options.branchScope, ['mine', 'all'], 'mine'),
    myEmails: list(options.myEmails),
    scanSeconds: whole(options.scanSeconds, 60, 10, 86_400),
    ghCallsPerHour: whole(options.ghCallsPerHour, 1000, 0, Number.MAX_SAFE_INTEGER),
    pollSeconds: whole(options.pollSeconds, 5, 1, 3_600),
    language: choice(options.language, ['en', 'fr'], 'en'),
    show: {
      waiting: flag(options.showWaiting, true),
      unread: flag(options.showUnread, true),
      working: flag(options.showWorking, true),
      branches: flag(options.showBranches, true),
      prs: flag(options.showPrs, true),
    },
    look: {
      waiting: look('waiting'),
      unread: look('unread'),
      working: look('working'),
      branches: look('branches'),
      prs: look('prs'),
    },
    listBackground: color(options.listBackground, 'inverseText'),
    // Not `subtle` or `inactive`: the desktop app draws those as greys as light as the
    // line's own text. It draws this one as a veil over the list's background.
    listHighlight: color(options.listHighlight, 'promptBorder'),
  }
}

/**
 * What tells one scan's settings from another's: every setting that changes what a scan
 * finds, and none that only changes how the pill looks or how often it is fed.
 */
export function scanSignature(s: Settings): string {
  return JSON.stringify([
    s.codeRoot,
    s.scanDepth,
    s.ignoreRepos,
    s.prScope,
    s.branchScope,
    s.myEmails,
    s.show.branches,
    s.show.prs,
  ])
}
