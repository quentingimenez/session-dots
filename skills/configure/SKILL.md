---
name: configure
description: Use when the user asks to change, explain or list the settings of session-dots, the mod that draws the row of counters above the message box (sessions waiting, finished, at work, branches with no pull request, open pull requests) and their hover lists - its colors, symbols, language, scanned folders, hidden counters, clicks, scan pace or gh quota - or when those counters vanished after a setting was changed.
---

# Configure session-dots

## Find the setting

Read both before answering or writing. They are the only lists of settings; do not work from memory.

- `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json`, under `userConfig`: each setting's key, type,
  default, allowed `options`, `min` and `max`.
- `${CLAUDE_PLUGIN_ROOT}/README.md`, section "Settings": what each one does. "GitHub quota" says what
  a scan costs.

If no setting does what the user wants, say so instead of picking the nearest one.

## Change it

Run `claude plugin list`. It tells how the mod is loaded, and so where its settings go. If both lines
below are there, the `@inline` one is the one that runs.

### `session-dots@<marketplace>`: installed

Pipe the values to this command, which checks them before it saves:

```
claude plugin configure session-dots@<marketplace> --values-stdin
```

It reads one JSON object from stdin, where every value is a string, numbers and booleans included:
`{"scanDepth":"2","showPrs":"false"}`. Settings left out keep their values.

### `session-dots@inline`: loaded from a folder

The command above does not know this one. Edit the user's `settings.json`, in `~/.claude` or in
`CLAUDE_CONFIG_DIR` when that is set:

```json
{
  "pluginConfigs": {
    "session-dots": {
      "options": { "language": "fr", "scanDepth": 2, "showPrs": false }
    }
  }
}
```

- Keep everything else in the file, and the options already set.
- When the file has a `session-dots@inline` entry, edit that one: it wins over `session-dots`.
- Give numbers and booleans as such, not as strings, and stay between `min` and `max`. **One number out
  of its range, or one value of the wrong type, and the whole mod does not load: every counter
  disappears.** Nothing checks this file before the mod reads it.
- To go back to a default, remove the key.

## After

Open sessions take the change by themselves, with no restart, even though the `configure` command says
to restart. Tell the user which setting went from what to what.

If the counters are gone, look for a bad value in `pluginConfigs` first.
