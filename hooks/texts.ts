// The words of the hover lists, in each language the `language` setting offers.

import type { Language } from './settings'

export type Texts = {
  /** The titles of the five lists. */
  waiting: string
  unread: string
  working: string
  branches: string
  prs: string
  /** After a branch or a pull request no session works on. */
  noSession: string
  /** After a repository whose scan failed. */
  scanFailed: string
  /** In place of the title of a session that has none. */
  untitled: string
}

export const TEXTS: Record<Language, Texts> = {
  en: {
    waiting: 'Waiting for an answer',
    unread: 'Finished, not read yet',
    working: 'At work',
    branches: 'Branches with no PR, not on the default branch',
    prs: 'Open PRs, not merged yet',
    noSession: 'no session',
    scanFailed: 'scan failed',
    untitled: 'untitled',
  },
  fr: {
    waiting: 'En attente de réponse',
    unread: 'Terminées, pas encore lues',
    working: 'En cours',
    branches: 'Branches sans PR, pas sur la branche par défaut',
    prs: 'PR ouvertes, pas encore mergées',
    noSession: 'aucune session',
    scanFailed: 'scan impossible',
    untitled: 'sans titre',
  },
}
