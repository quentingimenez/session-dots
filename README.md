# session-dots

A Claude Code mod that draws a small row of counters above the message box, so you can see
at a glance which sessions and branches wait for you.

| Counter | Meaning |
| --- | --- |
| yellow `●` | sessions waiting for an approval or an answer |
| blue `●` | sessions that finished and were not read yet |
| grey `●` | sessions at work |
| purple `⎇` | local branches with your commits, no pull request, and not on the default branch |
| green `↑` | your open pull requests: those of the account `gh` is signed in to |

Hover a counter to list what it counts, click a line to open its session. A counter at zero is
hidden, and a `?` means its source could not be read. The texts of the lists are in French.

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

- The Claude desktop app on Windows: the session counters read its session list, and a click
  opens a session through `explorer.exe`.
- Claude Code 2.1.356, the version it is tested with. The tests do not pass on 2.1.318.
- `git`, and `gh` signed in to GitHub.
- Your repositories directly under one folder: `~/code`, or the one you name.

## Setting

`codeRoot`, "Code folder": the folder whose repositories are scanned for branches and pull
requests, `~/code` when not set. Change it in `/config`.

## GitHub quota

GitHub's hourly quota belongs to the account, not to a session. All the open sessions therefore
share one scan a minute through the mod's store: one session claims it, the others show its
result. Each scan runs `gh` once to learn your account, then once or twice per repository.

`scan impossible` next to a repository means that one of its `git` or `gh` commands failed. When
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
and loads it again whenever a file of the mod changes there. The clone has its own setting: if
you had changed `codeRoot`, set it again in `/config`.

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

## Development

```
npm run verify
```

It validates the mod and runs its tests with the Claude Code version named in `package.json`,
fetched through `npx`, then runs the tests of `npm run reload` with `node --test`. CI runs the
same command on every pull request.

## License

MIT, see [LICENSE](LICENSE).
