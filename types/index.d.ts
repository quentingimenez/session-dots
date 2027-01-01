/** A session as the pill needs it to tie branches and PRs to it and open it. */
export type SessionRef = {
  id: string
  title: string
  cwd: string
  /** The worktree's branch, '' when the app gives none. */
  branch: string
  /** Its newest PR, 0 when none. */
  prNumber: number
  /**
   * Its sidebar state: needs_input, unread, working, idle or failed. From 0.12.0, needs_input
   * too when it ended its turn on a question nobody has answered. From 0.13.0, unread too when
   * it finished in a pane of a split view the person has not gone to. Absent before 0.6.0.
   */
  state?: string
  /** The claude:// link that opens it, '' when the organization turned links off. */
  link: string
}

export type Counts = {
  /** Sessions where an approval or a question waits, one that ended a turn included from 0.12.0. */
  needsInput: number
  /**
   * Sessions whose sidebar dot is blue: finished, not read yet. From 0.13.0, those that
   * finished in a pane the person has not gone to as well.
   */
  unread: number
  /** Sessions at work, background work included. Absent in values stored by 0.1.0. */
  working?: number
  /** The unarchived sessions. Absent in values stored before 0.4.0. */
  rows?: SessionRef[]
  /** Why the last poll failed, or null when it worked. */
  error: string | null
}

/**
 * A repository the scan found: its name, which is its path under its code folder
 * (`repo`, or `org/repo` when the search goes deeper), and its folder, slashes forward.
 */
export type RepoRef = { name: string; path: string }

export type BranchRef = {
  /** The repository's name. */
  repo: string
  name: string
  /** The repository's folder. Absent before 0.11.0, when one code folder was scanned one level deep. */
  path?: string
}

export type PrRef = {
  /** The repository's name. */
  repo: string
  number: number
  head: string
  title: string
  /** The repository's folder. Absent before 0.11.0. */
  path?: string
}

export type Branches = {
  /** Local branches whose code is not on their repository's default branch. */
  count: number
  /** Those branches, as `<repo>/<branch>`. */
  names: string[]
  /** The same branches, split. Absent in values stored before 0.4.0. */
  items?: BranchRef[]
  /**
   * The open PRs the `prScope` setting counts, not yet merged. Absent in values stored
   * before 0.4.0; before 0.10.2 a collaborator's were held too, and from then to 0.11.0
   * mine alone.
   */
  openPrs?: PrRef[]
  /**
   * Repositories whose scan failed, left out of the count, and from 0.11.0 the code
   * folders that could not be read. Absent before 0.8.0.
   */
  failedRepos?: string[]
  /** Every repository found under the code folders, scanned or not. Absent before 0.11.0. */
  repos?: RepoRef[]
  /** How many times the scan ran gh. Absent before 0.11.0. */
  ghCalls?: number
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
