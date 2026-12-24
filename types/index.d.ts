/** A session as the pill needs it to tie branches and PRs to it and open it. */
export type SessionRef = {
  id: string
  title: string
  cwd: string
  /** The worktree's branch, '' when the app gives none. */
  branch: string
  /** Its newest PR, 0 when none. */
  prNumber: number
  /** Its sidebar state: needs_input, unread, working, idle or failed. Absent before 0.6.0. */
  state?: string
  /** The claude:// link that opens it, '' when the organization turned links off. */
  link: string
}

export type Counts = {
  /** Sessions whose sidebar dot is yellow: an approval or a question waits. */
  needsInput: number
  /** Sessions whose sidebar dot is blue: finished, not read yet. */
  unread: number
  /** Sessions at work, background work included. Absent in values stored by 0.1.0. */
  working?: number
  /** The unarchived sessions. Absent in values stored before 0.4.0. */
  rows?: SessionRef[]
  /** Why the last poll failed, or null when it worked. */
  error: string | null
}

export type BranchRef = { repo: string; name: string }

export type PrRef = { repo: string; number: number; head: string; title: string }

export type Branches = {
  /** Local branches whose code is not on their repository's default branch. */
  count: number
  /** Those branches, as `<repo>/<branch>`. */
  names: string[]
  /** The same branches, split. Absent in values stored before 0.4.0. */
  items?: BranchRef[]
  /**
   * My open PRs not yet merged. Absent in values stored before 0.4.0; before 0.10.2 a
   * collaborator's were held too.
   */
  openPrs?: PrRef[]
  /** Repositories whose scan failed, left out of the count. Absent before 0.8.0. */
  failedRepos?: string[]
  /** Why the last scan failed, or null when it worked. */
  error: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'session-dots': {
      counts: Counts | null
      branches: Branches | null
      /** How many times the pill's drawing has failed. Absent before 0.10.1. */
      failures: number
    }
  }
}
