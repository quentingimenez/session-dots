import type { PluginOptions } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { scanSignature, settingsFrom } from './settings'

/** What the manifest's defaults come to. */
const DEFAULTS = {
  codeRoot: '~/code',
  scanDepth: 1,
  ignoreRepos: [],
  prScope: 'mine',
  branchScope: 'mine',
  myEmails: [],
  scanSeconds: 60,
  ghCallsPerHour: 1000,
  pollSeconds: 5,
  language: 'en',
  show: { waiting: true, unread: true, working: true, branches: true, prs: true },
  look: {
    waiting: { color: 'warning', glyph: '●' },
    unread: { color: 'suggestion', glyph: '●' },
    working: { color: 'text', glyph: '●' },
    branches: { color: 'merged', glyph: '⋎' },
    prs: { color: 'success', glyph: '↑' },
  },
  clicks: { plain: 'replace', key: 'ctrl', middle: 'beside' },
  listLayout: 'columns',
  listBackground: '#80808033',
  listHighlight: '#80808044',
}

test('with nothing set, every setting has its default', () => {
  expect(settingsFrom({})).toEqual(DEFAULTS)
})

test('every setting is read from its own option', () => {
  const got = settingsFrom({
    codeRoot: 'D:\\src;~/work',
    scanDepth: 3,
    ignoreRepos: 'old;forks',
    prScope: 'all',
    branchScope: 'all',
    myEmails: 'me@work.example',
    scanSeconds: 300,
    ghCallsPerHour: 200,
    pollSeconds: 30,
    language: 'fr',
    showWaiting: false,
    showUnread: false,
    showWorking: false,
    showBranches: false,
    showPrs: false,
    waitingColor: 'warning',
    unreadColor: '#111111',
    workingColor: '#222222',
    branchesColor: '#333333',
    prsColor: '#444444',
    waitingGlyph: 'W',
    unreadGlyph: 'U',
    workingGlyph: 'R',
    branchesGlyph: 'B',
    prsGlyph: 'P',
    clickOpens: 'beside',
    otherClickKey: 'shift',
    middleClickOpens: 'none',
    listLayout: 'groups',
    listBackground: '#ffffff',
    listHighlight: '#dddddd',
  })
  expect(got).toEqual({
    codeRoot: 'D:\\src;~/work',
    scanDepth: 3,
    ignoreRepos: ['old', 'forks'],
    prScope: 'all',
    branchScope: 'all',
    myEmails: ['me@work.example'],
    scanSeconds: 300,
    ghCallsPerHour: 200,
    pollSeconds: 30,
    language: 'fr',
    show: { waiting: false, unread: false, working: false, branches: false, prs: false },
    look: {
      waiting: { color: 'warning', glyph: 'W' },
      unread: { color: '#111111', glyph: 'U' },
      working: { color: '#222222', glyph: 'R' },
      branches: { color: '#333333', glyph: 'B' },
      prs: { color: '#444444', glyph: 'P' },
    },
    clicks: { plain: 'beside', key: 'shift', middle: 'none' },
    listLayout: 'groups',
    listBackground: '#ffffff',
    listHighlight: '#dddddd',
  })
})

test('a number out of its bounds is brought back inside them', () => {
  expect(settingsFrom({ scanDepth: 0 }).scanDepth).toBe(1)
  expect(settingsFrom({ scanDepth: 4 }).scanDepth).toBe(4)
  expect(settingsFrom({ scanDepth: 9 }).scanDepth).toBe(4)
  expect(settingsFrom({ scanSeconds: 3 }).scanSeconds).toBe(10)
  expect(settingsFrom({ scanSeconds: 10 }).scanSeconds).toBe(10)
  expect(settingsFrom({ scanSeconds: 1e9 }).scanSeconds).toBe(86_400)
  expect(settingsFrom({ pollSeconds: 0 }).pollSeconds).toBe(1)
  expect(settingsFrom({ pollSeconds: 1e9 }).pollSeconds).toBe(3_600)
  expect(settingsFrom({ ghCallsPerHour: -5 }).ghCallsPerHour).toBe(0)
  // No limit is a choice of its own, not a missing value.
  expect(settingsFrom({ ghCallsPerHour: 0 }).ghCallsPerHour).toBe(0)
})

test('a number is whole, and may come as text', () => {
  expect(settingsFrom({ scanDepth: 2.7 }).scanDepth).toBe(2)
  expect(settingsFrom({ scanSeconds: '120' }).scanSeconds).toBe(120)
  expect(settingsFrom({ scanSeconds: ' 90 ' }).scanSeconds).toBe(90)
})

test('what is no number leaves the default', () => {
  expect(settingsFrom({ scanSeconds: 'soon' }).scanSeconds).toBe(60)
  expect(settingsFrom({ scanSeconds: '' }).scanSeconds).toBe(60)
  expect(settingsFrom({ scanSeconds: '  ' }).scanSeconds).toBe(60)
  expect(settingsFrom({ scanSeconds: Number.NaN }).scanSeconds).toBe(60)
  expect(settingsFrom({ scanSeconds: Number.POSITIVE_INFINITY }).scanSeconds).toBe(60)
  expect(settingsFrom({ scanSeconds: true }).scanSeconds).toBe(60)
})

test('a choice outside its values leaves the default', () => {
  expect(settingsFrom({ prScope: 'not-bots' }).prScope).toBe('not-bots')
  expect(settingsFrom({ prScope: 'everyone' }).prScope).toBe('mine')
  expect(settingsFrom({ branchScope: 'none' }).branchScope).toBe('mine')
  expect(settingsFrom({ language: 'de' }).language).toBe('en')
  expect(settingsFrom({ language: 3 }).language).toBe('en')
  // Nothing typed is no choice either.
  expect(settingsFrom({ prScope: '' }).prScope).toBe('mine')
  expect(settingsFrom({ branchScope: '' }).branchScope).toBe('mine')
  expect(settingsFrom({ language: '' }).language).toBe('en')
  expect(settingsFrom({ listLayout: 'groups' }).listLayout).toBe('groups')
  expect(settingsFrom({ listLayout: 'rows' }).listLayout).toBe('columns')
  expect(settingsFrom({ listLayout: '' }).listLayout).toBe('columns')
  for (const key of ['ctrl', 'alt', 'shift', 'none']) expect(settingsFrom({ otherClickKey: key }).clicks.key).toBe(key)
  for (const opens of ['beside', 'replace', 'none']) expect(settingsFrom({ middleClickOpens: opens }).clicks.middle).toBe(opens)
  for (const bad of ['', 'meta', 'window']) {
    const options = { clickOpens: bad, otherClickKey: bad, middleClickOpens: bad }
    expect(settingsFrom(options).clicks).toEqual({ plain: 'replace', key: 'ctrl', middle: 'beside' })
  }
  // A plain click always opens: turned off, nothing would.
  expect(settingsFrom({ clickOpens: 'none' }).clicks.plain).toBe('replace')
})

test('a toggle that is no boolean leaves the counter shown', () => {
  expect(settingsFrom({ showPrs: 'false' }).show.prs).toBe(true)
  expect(settingsFrom({ showPrs: 0 }).show.prs).toBe(true)
})

test('an empty code folder leaves the default', () => {
  expect(settingsFrom({ codeRoot: '' }).codeRoot).toBe('~/code')
  expect(settingsFrom({ codeRoot: '   ' }).codeRoot).toBe('~/code')
  expect(settingsFrom({ codeRoot: 7 }).codeRoot).toBe('~/code')
})

test('a list is split on semicolons, its blanks dropped', () => {
  expect(settingsFrom({ ignoreRepos: ' repoA ; ;org/api;' }).ignoreRepos).toEqual(['repoa', 'org/api'])
  expect(settingsFrom({ ignoreRepos: ['one', ' two '] }).ignoreRepos).toEqual(['one', 'two'])
  expect(settingsFrom({ ignoreRepos: 4 }).ignoreRepos).toEqual([])
})

test('a repository left out is named in lower case, slashes forward, none at the ends', () => {
  expect(settingsFrom({ ignoreRepos: 'Org\\Api\\;/Forks/;//' }).ignoreRepos).toEqual(['org/api', 'forks'])
  expect(settingsFrom({ ignoreRepos: '//Team/Api//' }).ignoreRepos).toEqual(['team/api'])
})

test('an address of mine is kept in lower case', () => {
  expect(settingsFrom({ myEmails: ' Me@Example.com ;12+me@users.noreply.github.com' }).myEmails).toEqual([
    'me@example.com',
    '12+me@users.noreply.github.com',
  ])
})

test('a color is a hex value or a name, anything else leaves the default', () => {
  const color = (value: string) => settingsFrom({ prsColor: value }).look.prs.color
  for (const ok of ['#fff', '#FFFA', '#12ab9F', '#12ab9f80', 'warning', 'inverseText', 'surface-0', 'red']) {
    expect(color(ok)).toBe(ok)
  }
  expect(color('  #fff ')).toBe('#fff')
  for (const bad of ['', '#', '#12', '#12345', '#1234567', '#123456789', '#ggg', 'fff#', 'x#fff', 'red#fff', 'red;blue', 'url(x)', 'rgb(1,2,3)', '-red', '9lives', 'a b']) {
    expect(color(bad)).toBe('success')
  }
  expect(color(`a${'b'.repeat(31)}`)).toBe(`a${'b'.repeat(31)}`)
  expect(color(`a${'b'.repeat(32)}`)).toBe('success')
  expect(settingsFrom({ listBackground: 'no good' }).listBackground).toBe('#80808033')
  expect(settingsFrom({ listHighlight: 'no good' }).listHighlight).toBe('#80808044')
})

test('a symbol is one to four characters with no blank, anything else leaves the default', () => {
  const glyph = (value: string) => settingsFrom({ branchesGlyph: value }).look.branches.glyph
  for (const ok of ['◆', 'PR', 'abcd', '🟡', '🟡🟡🟡🟡']) expect(glyph(ok)).toBe(ok)
  expect(glyph(' ▶ ')).toBe('▶')
  for (const bad of ['', '   ', 'abcde', 'a b', 'a\tb', 'a\u0007', '🟡🟡🟡🟡🟡']) expect(glyph(bad)).toBe('⋎')
})

test('the scan is told apart by what changes its result, not by how the pill looks', () => {
  const base = scanSignature(settingsFrom({}))
  const changing: PluginOptions[] = [
    { codeRoot: 'D:/src' },
    { scanDepth: 2 },
    { ignoreRepos: 'old' },
    { prScope: 'all' },
    { branchScope: 'all' },
    { myEmails: 'me@work.example' },
    { showBranches: false },
    { showPrs: false },
  ]
  for (const options of changing) expect(scanSignature(settingsFrom(options))).not.toBe(base)
  const keeping: PluginOptions[] = [
    { language: 'fr' },
    { showWaiting: false },
    { showUnread: false },
    { showWorking: false },
    { prsColor: '#000000' },
    { prsGlyph: 'P' },
    { listBackground: '#000000' },
    { listLayout: 'groups' },
    { clickOpens: 'beside' },
    { otherClickKey: 'alt' },
    { middleClickOpens: 'none' },
    { scanSeconds: 300 },
    { ghCallsPerHour: 0 },
    { pollSeconds: 30 },
  ]
  for (const options of keeping) expect(scanSignature(settingsFrom(options))).toBe(base)
})
