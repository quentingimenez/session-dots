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

## Development

```
npm run verify
```

It validates the mod and runs its tests with the Claude Code version named in `package.json`,
fetched through `npx`. CI runs the same command on every pull request.

## License

MIT, see [LICENSE](LICENSE).
