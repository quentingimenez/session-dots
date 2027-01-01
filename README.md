<div align="center">

# session-dots

**See at a glance which Claude Code sessions, branches and pull requests wait for you.**

[![verify](https://github.com/quentingimenez/session-dots/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/quentingimenez/session-dots/actions/workflows/verify.yml)
[![version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fquentingimenez%2Fsession-dots%2Fmain%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=8a63d2)](.claude-plugin/plugin.json)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Install](#install) · [Counters](#counters) · [Settings](#settings) · [GitHub quota](#github-quota) · [Updating](#updating) · [Development](#development)

<img src="docs/counters.svg" width="720" alt="Five counters above the message box: 2 sessions waiting, 1 finished, 2 at work, 5 branches with no pull request, 2 open pull requests. The list of the branches is open, each line with its repository in a color of its own.">

<sub>An illustration, with made-up repositories.</sub>

</div>

session-dots is a Claude Code mod that draws a small row of counters above the message box.
Hover a counter to list what it counts, click a line to open its session. Middle-click it, or hold
Ctrl, to open it in a new pane of the split view, beside the sessions already there. Which click
does what is a [setting](#settings).

## Install

At the prompt of a terminal session:

```
/plugin install session-dots --marketplace quentingimenez/session-dots
```

Or from a shell:

```
claude plugin install session-dots --marketplace quentingimenez/session-dots
```

Every setting has a default. If your repositories are not in `~/code`, set
[`codeRoot`](#settings) in `/config`.

### Requirements

| For | You need |
| --- | --- |
| The mod | Claude Code 2.1.356, the version it is tested with. The tests do not pass on 2.1.318 |
| The three session counters | The Claude desktop app. Without it, turn them off: the two others work alone |
| The branch and pull request counters | `git`, and `gh` signed in to GitHub. With both counters off, neither is run |

The mod is written and used on Windows. macOS and Linux are covered by its tests, which CI runs
on the three systems, and not by daily use.

<details>
<summary>How a click opens a session, and what a second account changes</summary>

The session counters read the app's list of sessions, and a click opens a session through
`explorer.exe` on Windows, `open` on macOS and `xdg-open` on Linux.

With a second account in an app of its own (`claude-desktop.exe --user-data-dir=<folder>`), each
app counts its own sessions, and on Windows a click opens them in that app, through
`claude-desktop.exe`. On macOS and Linux the link goes to the app the system picks.

A session the main window already shows is gone to, whichever the click. Otherwise it takes the place
of another (`replace`) or gets a new pane in the main window (`beside`). For a new pane the app may
ask you to confirm first, unless the session you click from is in Auto or Bypass permissions mode.
When it opens none, a message says so and nothing is replaced.

</details>

## Counters

| Counter | What it counts |
| --- | --- |
| 🟡 yellow `●` | Sessions waiting for an approval or an answer |
| 🔵 blue `●` | Sessions that finished and were not read yet |
| ⚪ white `●` | Sessions at work |
| 🟣 purple `⋎` | Local branches with your commits, no pull request, and not on the default branch |
| 🟢 green `↑` | Your open pull requests: those of the account `gh` is signed in to |

A counter at zero is hidden, and a `?` means its source could not be read.

<details>
<summary>When a session counts as waiting or unread</summary>

**Questions stay yellow.** The app shows a question that ends a turn, the one in the box with
buttons under the answer, as a finished turn: blue, then nothing once it was read. The mod keeps
such a session yellow until you write in it again, this session included. Closing the box without
an answer does not count as one: the mod cannot see it. A session has to run the mod for its
questions to be known.

**A side pane is not read.** The app also takes a session it shows in any pane of a split view as
read: one that finishes beside the pane you are in gets no blue dot. The mod counts it as blue
until you go to its pane or write in it. Panes are looked at every `pollSeconds`, so a shorter
visit can be missed.

</details>

### Lists

Each line starts with its repository, in a color of its own that is the same in every list. Two
repositories share a color only when the lists hold more than six of them.

Set `listLayout` to `groups` to have the lines of a repository under its name instead, with a
stripe of its color down the side:

<div align="center">
<img src="docs/list-groups.svg" width="720" alt="The same list of branches in the groups layout: each repository's name is a heading over its lines, with a stripe of its color down the side.">
</div>

A list longer than the room above the message box shows what fits. Click `▲` or `▼` to move by a
page (the figure beside it says how many lines are left that way), or pull the bar at its right.
The mouse wheel does not scroll it: the app does not pass the wheel on to a mod.

## Settings

Change them in `/config`, or ask Claude: the mod comes with a [skill](skills/configure/SKILL.md) that
tells it where the settings are and how to write them. The ones most likely to matter to you:

| To | Set |
| --- | --- |
| Scan other folders than `~/code` | `codeRoot` to `~/work;~/oss` |
| Find repositories sorted by owner, `~/code/org/repo` | `scanDepth` to `2` |
| Count the branches you committed to with another address | `myEmails` to that address |
| Have a plain click open a new pane | `clickOpens` to `beside`: Ctrl+click then replaces |
| Hide a counter | `showWaiting`, `showUnread`, `showWorking`, `showBranches` or `showPrs` to off |
| Have the lists in French | `language` to `fr` |

All of them, by subject:

<details>
<summary><b>What is scanned</b>: folders, depth, repositories left out</summary>

| Setting | Default | Effect |
| --- | --- | --- |
| `codeRoot` | `~/code` | The folders whose repositories are scanned, separated by `;`. A leading `~` is your home folder. A folder that is itself a repository counts as that one repository |
| `scanDepth` | `1` | How many levels under each folder are searched for repositories, 1 to 4. With 2, `~/code/org/repo` is found and listed as `org/repo`. A repository is not searched further down, and neither is a hidden folder or `node_modules`. Each level adds folder reads to every scan |
| `ignoreRepos` | none | Repositories that are not scanned, separated by `;`: a name as the lists show it (`repo`, `org/repo`), or a folder of repositories (`org`) |

</details>

<details>
<summary><b>What is counted</b>: whose pull requests and branches, which counters</summary>

| Setting | Default | Effect |
| --- | --- | --- |
| `prScope` | `mine` | `mine`: the open pull requests of the account `gh` is signed in to. `not-bots`: everyone's but bots'. `all`: every open pull request |
| `branchScope` | `mine` | `mine`: the branches that hold a commit of yours. `all`: every local branch with commits of its own and no pull request |
| `myEmails` | none | Commit addresses that are yours besides each repository's `user.email`, separated by `;`: a GitHub noreply address, a work and a personal one |
| `showWaiting` `showUnread` `showWorking` `showBranches` `showPrs` | on | Draws each counter, or not |

</details>

<details>
<summary><b>How often</b>: scans, GitHub calls, session checks</summary>

| Setting | Default | Effect |
| --- | --- | --- |
| `scanSeconds` | `60` | The shortest wait between two scans of the repositories, 10 at least |
| `ghCallsPerHour` | `1000` | The most `gh` calls the scans may make in an hour. `0` sets no limit |
| `pollSeconds` | `5` | How often the list of sessions is read, 1 at least |

</details>

<details>
<summary><b>What a click does</b>: plain, with a key held, middle button</summary>

| Setting | Default | Effect |
| --- | --- | --- |
| `clickOpens` | `replace` | A plain click on a session. `replace`: it takes the place of another. `beside`: it gets a new pane in the split view |
| `otherClickKey` | `ctrl` | The key to hold for a click to do the other of the two: `ctrl`, `alt`, `shift`, or `none`. On a Mac, where Ctrl+click is a right click, set `alt` or `shift` |
| `middleClickOpens` | `beside` | A middle click on a session: `beside`, `replace`, or `none` for nothing |

</details>

<details>
<summary><b>How it looks</b>: language, colors, symbols, lists</summary>

| Setting | Default | Effect |
| --- | --- | --- |
| `language` | `en` | The language of the lists: `en` or `fr` |
| `waitingColor` `unreadColor` `workingColor` `branchesColor` `prsColor` | `warning` `suggestion` `text` `merged` `success` | Each counter's color: a key of your theme, or a hex color such as `#e5b400` |
| `waitingGlyph` `unreadGlyph` `workingGlyph` `branchesGlyph` `prsGlyph` | `●` `●` `●` `⋎` `↑` | Each counter's symbol, one to four characters |
| `listLayout` | `columns` | How the lists tell repositories apart. `columns`: a column of their names, each in its color. `groups`: the lines of each repository under its name, with a stripe of its color |
| `listBackground` | `#80808033` | The background of the hover list, a hex color or a key of your theme. The default is a see-through grey, over the theme's own background |
| `listHighlight` | `#80808044` | The background of the list's line under the pointer, and of the scroll bar's track. A key your theme keeps for text, such as `subtle`, makes that line hard to read |

</details>

A value the mod cannot read (a color that is neither a hex color nor one word, a symbol of five
characters, a word that is not one of a setting's choices) falls back to its default.

> [!WARNING]
> If you edit `settings.json` by hand, a number out of its range or a value of the wrong type, such as
> `"2"` for `2`, keeps the whole mod from loading: every counter disappears until it is corrected.

## GitHub quota

GitHub's hourly quota, about 5,000 requests for a signed-in account, belongs to the account
and not to a session: it is shared with everything else you do with `gh`. All the open
sessions therefore share one scan through the mod's store: one session claims it, the others
show its result.

By default the scans make at most 1,000 `gh` calls an hour. To spend less:

- raise `scanSeconds`, or lower `ghCallsPerHour`;
- name the repositories you do not work in under `ignoreRepos`;
- turn the branch counter off (no second call per repository), or both counters off (no call
  at all).

<details>
<summary>What a scan costs</summary>

A scan runs `gh`:

- once to learn your account, when `prScope` is `mine` and the pull request counter is on;
- once per repository that has a default branch on `origin`, to list its open pull requests;
- once more per repository where a local branch has commits of its own and no open pull
  request, to tell the branches whose pull request was merged.

With 20 repositories that is 20 to 41 calls a scan, so 1,200 to 2,460 an hour at one scan a
minute. `ghCallsPerHour` keeps it lower: each scan counts its calls, and the wait before the
next one grows until that pace holds. At the default of 1,000 an hour, 20 repositories are
scanned every 72 to 148 seconds.

</details>

> [!TIP]
> `scan failed` next to a repository means that one of its `git` or `gh` commands failed. When
> every repository shows it, check the quota with `gh api rate_limit`.

## Updating

Installed as above, the mod is a copy made at install time. A new version reaches a session
through `claude plugin update`, then `/reload-plugins` typed in that session: one session at a
time.

<details>
<summary><b>Update every open session at once</b>, with none restarted</summary>

Have the sessions load the mod from a clone that they watch.

1. Clone the repository outside your code folder, so that the mod does not count the clone:

   ```
   git clone https://github.com/quentingimenez/session-dots.git $HOME/.claude/mods/session-dots
   ```

2. Name the clone in the `env` block of `~/.claude/settings.json`:

   ```json
   {
     "env": {
       "CLAUDE_CODE_PLUGIN_DIRS": "~/.claude/mods/session-dots",
       "CLAUDE_CODE_PLUGIN_DIR_WATCH": "1"
     }
   }
   ```

3. Restart the sessions once: a session reads these two variables when it starts.

Each session then loads the mod from the clone, in place of an installed copy of the same name,
and loads it again whenever a file of the mod changes there. The clone has its own settings:
those you had changed, set them again in `/config`.

### Reload the clone

From a checkout of this repository, the clone included:

```
npm run reload
```

It fast-forwards the clone to its upstream branch. Each session that watches the clone then
loads the new version by itself: within about half a minute, or at the end of its turn if it is
busy. A version that fails to load leaves the previous one running.

```
npm run reload -- --force
```

It does the same, then has the sessions load the mod again even when there was nothing new. For
that it adds a line at the end of the clone's `plugin.json` for two seconds, then puts the file
back as it was.

The command finds the clone through `CLAUDE_CODE_PLUGIN_DIRS`, in the environment or else in
`~/.claude/settings.json`. It discards nothing: a clone with local changes, or one that cannot
fast-forward, stops it before a file moves. It cannot see the sessions: one that started before
step 2 keeps its version until it restarts.

One run is enough for several accounts: the sessions of every app that shares `~/.claude` watch
the same clone.

</details>

## Development

```
npm run verify
```

It validates the mod and runs its tests with the Claude Code version named in `package.json`,
fetched through `npx`, then runs the tests of `npm run reload` and those that hold this page and the
skill to the settings, with `node --test`. CI runs the same command on every pull request, on Windows,
Linux and macOS.

| Path | What it holds |
| --- | --- |
| [`hooks/register.tsx`](hooks/register.tsx) | The mod's entry: reads the sessions, scans the repositories, builds the counters |
| [`hooks/pill.tsx`](hooks/pill.tsx) | Draws the counters and their lists |
| [`hooks/pill-model.ts`](hooks/pill-model.ts) | What is drawn and where the pointer lands on it, as plain functions |
| [`hooks/settings.ts`](hooks/settings.ts) | Checks the settings that [`plugin.json`](.claude-plugin/plugin.json) declares |
| [`skills/configure/SKILL.md`](skills/configure/SKILL.md) | Tells an agent how to read and change the settings |
| [`scripts/reload.mjs`](scripts/reload.mjs) | `npm run reload` |

## License

[MIT](LICENSE)
