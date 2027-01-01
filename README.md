# session-dots

A Claude Code mod that draws a small row of counters above the message box, so you can see
at a glance which sessions and branches wait for you.

| Counter | Meaning |
| --- | --- |
| yellow `●` | sessions waiting for an approval or an answer |
| blue `●` | sessions that finished and were not read yet |
| white `●` | sessions at work |
| purple `⋎` | local branches with your commits, no pull request, and not on the default branch |
| green `↑` | your open pull requests: those of the account `gh` is signed in to |

The app shows a question that ends a turn, the one in the box with buttons under the answer, as
a finished turn: blue, then nothing once it was read. The mod keeps such a session yellow until
you write in it again, this session included. Closing the box without an answer does not count
as one: the mod cannot see it. A session has to run the mod for its questions to be known.

The app also takes a session it shows in any pane of a split view as read: one that finishes
beside the pane you are in gets no blue dot. The mod counts it as blue until you go to its pane
or write in it. Panes are looked at every `pollSeconds`, so a shorter visit can be missed.

Hover a counter to list what it counts, click a line to open its session. A counter at zero is
hidden, and a `?` means its source could not be read.

Each line starts with its repository, in a color of its own that is the same in every list. Two
repositories share a color only when the lists hold more than six of them. Set `listLayout` to
`groups` to have the lines of a repository under its name instead, with a stripe of its color
down the side.

A list longer than the room above the message box shows what fits. Click `▲` or `▼` to move by a
page (the figure beside it says how many lines are left that way), or pull the bar at its right.
The mouse wheel does not scroll it: the app does not pass the wheel on to a mod.

That is how it comes. Which counters are drawn, what they count, their colors and symbols, the
language of the lists and how often GitHub is asked are all [settings](#settings).

## Install

At the prompt of a terminal session:

```
/plugin install session-dots --marketplace quentingimenez/session-dots
```

From a shell:

```
claude plugin install session-dots --marketplace quentingimenez/session-dots
```

## Requirements

- Claude Code 2.1.356, the version it is tested with. The tests do not pass on 2.1.318.
- The Claude desktop app, for the three session counters: they read its list of sessions, and
  a click opens a session through `explorer.exe` on Windows, `open` on macOS and `xdg-open`
  on Linux. Without the app, turn those three counters off: the two others work alone.
  With a second account in an app of its own (`claude-desktop.exe --user-data-dir=<folder>`),
  each app counts its own sessions, and on Windows a click opens them in that app, through
  `claude-desktop.exe`. On macOS and Linux the link goes to the app the system picks.
- `git`, and `gh` signed in to GitHub, for the branch and pull request counters. With both
  turned off neither is run.
- Your repositories under one or several folders: `~/code`, or those you name.

The mod is written and used on Windows. macOS and Linux are covered by its tests, which CI
runs on the three systems, and not by daily use.

## Settings

Change them in `/config`. Every one has a default, so none has to be set.

### What is scanned

| Setting | Default | Effect |
| --- | --- | --- |
| `codeRoot` | `~/code` | The folders whose repositories are scanned, separated by `;`. A leading `~` is your home folder. A folder that is itself a repository counts as that one repository |
| `scanDepth` | `1` | How many levels under each folder are searched for repositories, 1 to 4. With 2, `~/code/org/repo` is found and listed as `org/repo`. A repository is not searched further down, and neither is a hidden folder or `node_modules`. Each level adds folder reads to every scan |
| `ignoreRepos` | none | Repositories that are not scanned, separated by `;`: a name as the lists show it (`repo`, `org/repo`), or a folder of repositories (`org`) |

### What is counted

| Setting | Default | Effect |
| --- | --- | --- |
| `prScope` | `mine` | `mine`: the open pull requests of the account `gh` is signed in to. `not-bots`: everyone's but bots'. `all`: every open pull request |
| `branchScope` | `mine` | `mine`: the branches that hold a commit of yours. `all`: every local branch with commits of its own and no pull request |
| `myEmails` | none | Commit addresses that are yours besides each repository's `user.email`, separated by `;`: a GitHub noreply address, a work and a personal one |
| `showWaiting` `showUnread` `showWorking` `showBranches` `showPrs` | on | Draws each counter, or not |

### How often

| Setting | Default | Effect |
| --- | --- | --- |
| `scanSeconds` | `60` | The shortest wait between two scans of the repositories, 10 at least |
| `ghCallsPerHour` | `1000` | The most `gh` calls the scans may make in an hour. `0` sets no limit |
| `pollSeconds` | `5` | How often the list of sessions is read, 1 at least |

### How it looks

| Setting | Default | Effect |
| --- | --- | --- |
| `language` | `en` | The language of the lists: `en` or `fr` |
| `waitingColor` `unreadColor` `workingColor` `branchesColor` `prsColor` | `warning` `suggestion` `text` `merged` `success` | Each counter's color: a key of your theme, or a hex color such as `#e5b400` |
| `waitingGlyph` `unreadGlyph` `workingGlyph` `branchesGlyph` `prsGlyph` | `●` `●` `●` `⋎` `↑` | Each counter's symbol, one to four characters |
| `listLayout` | `columns` | How the lists tell repositories apart. `columns`: a column of their names, each in its color. `groups`: the lines of each repository under its name, with a stripe of its color |
| `listBackground` | `#80808033` | The background of the hover list, a hex color or a key of your theme. The default is a see-through grey, over the theme's own background |
| `listHighlight` | `#80808044` | The background of the list's line under the pointer, and of the scroll bar's track. A key your theme keeps for text, such as `subtle`, makes that line hard to read |

A value the mod cannot read (a color that is neither a hex color nor one word, a number out
of its range, a symbol of five characters) falls back to its default or to the nearest bound.

## GitHub quota

GitHub's hourly quota, about 5,000 requests for a signed-in account, belongs to the account
and not to a session: it is shared with everything else you do with `gh`. All the open
sessions therefore share one scan through the mod's store: one session claims it, the others
show its result.

A scan runs `gh`:

- once to learn your account, when `prScope` is `mine` and the pull request counter is on;
- once per repository that has a default branch on `origin`, to list its open pull requests;
- once more per repository where a local branch has commits of its own and no open pull
  request, to tell the branches whose pull request was merged.

With 20 repositories that is 20 to 41 calls a scan, so 1,200 to 2,460 an hour at one scan a
minute. `ghCallsPerHour` keeps it lower: each scan counts its calls, and the wait before the
next one grows until that pace holds. At the default of 1,000 an hour, 20 repositories are
scanned every 72 to 148 seconds.

To spend less:

- raise `scanSeconds`, or lower `ghCallsPerHour`;
- name the repositories you do not work in under `ignoreRepos`;
- turn the branch counter off (no second call per repository), or both counters off (no call
  at all).

`scan failed` next to a repository means that one of its `git` or `gh` commands failed. When
every repository shows it, check the quota with `gh api rate_limit`.

## Updating every open session

Installed as above, the mod is a copy made at install time. A new version reaches a session
through `claude plugin update`, then `/reload-plugins` typed in that session: one session at a
time.

To update all the open sessions at once, with none restarted, have them load the mod from a
clone that they watch.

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

## Development

```
npm run verify
```

It validates the mod and runs its tests with the Claude Code version named in `package.json`,
fetched through `npx`, then runs the tests of `npm run reload` with `node --test`. CI runs the
same command on every pull request, on Windows, Linux and macOS.

## License

MIT, see [LICENSE](LICENSE).
