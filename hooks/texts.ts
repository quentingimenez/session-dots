// The words of the hover lists and of the toast, in each language the `language` setting offers.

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
  /** The toast for a session the app did not open in a pane of its own. */
  notBeside: string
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
    notBeside: 'The app did not open this session in the grid. Drag it there from the sidebar.',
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
    notBeside: "L'app n'a pas ouvert cette session dans la grille. Glissez-la depuis la barre latérale.",
  },
}
