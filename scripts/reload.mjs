#!/usr/bin/env node
// Brings the mod up to date in every open session, with no session restarted.
//
// The sessions load the mod from a folder they watch (CLAUDE_CODE_PLUGIN_DIRS, see the
// README): when a file of the mod changes there, each session loads the mod again, within
// about half a minute when it is idle, at the end of its turn when it is busy. So this
// command changes that folder and nothing else: it fast-forwards it to its upstream branch,
// and with --force it also has the sessions load again the version they already hold.
//
// It never discards anything: a folder with local changes, or one that cannot fast-forward,
// stops it before a file moves.

import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const MOD = 'session-dots'
const DIRS = 'CLAUDE_CODE_PLUGIN_DIRS'
const WATCH = 'CLAUDE_CODE_PLUGIN_DIR_WATCH'
const USAGE = 'usage: node scripts/reload.mjs [--force]'

const WHEN = 'within about half a minute, or at the end of its turn if it is busy.'

/**
 * How long --force leaves its extra line in the manifest. Measured on Claude Code 2.1.356:
 * a session that hears of the folder's changes as they happen loads the mod again when the
 * line stays half a second. One that only looks at the folder every 30 seconds, as a session
 * does after a quiet minute, sees afterwards that the manifest was written, and so does a
 * busy one at the end of its turn.
 */
export const HOLD_MS = 2000

const manifestOf = dir => join(dir, '.claude-plugin', 'plugin.json')

/** The manifest of the mod in `dir`, undefined when `dir` holds none that can be read. */
function readManifest(dir) {
  try {
    return JSON.parse(readFileSync(manifestOf(dir)))
  } catch {
    return undefined
  }
}

function git(dir, ...args) {
  try {
    // Piped, so that what git says of a failure is in the error and nowhere else.
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }).trimEnd()
  } catch (error) {
    const said = String(error.stderr || error.message).trim()
    throw new Error(`git ${args.join(' ')} failed in ${dir}:\n${said}`)
  }
}

/** The `env` block of the user settings, empty when there is no settings file. */
function userEnv(home) {
  const file = join(home, '.claude', 'settings.json')
  try {
    return JSON.parse(readFileSync(file)).env ?? {}
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw new Error(`cannot read ${file}: ${error.message}`)
  }
}

/** The one folder of `list`, a path list as the sessions read it, that holds the mod. */
function watchedFolder(list = '', home) {
  // An empty entry would name the folder the command runs from: a checkout of the mod.
  const folders = list
    .split(delimiter)
    .filter(entry => entry !== '')
    .map(entry => resolve(entry.replace(/^~(?=[\\/])/, () => home)))
  const copies = folders.filter(dir => readManifest(dir)?.name === MOD)
  if (copies.length > 1) {
    throw new Error(`${copies.length} watched folders hold ${MOD}, keep one:\n${copies.join('\n')}`)
  }
  if (copies.length === 0) {
    const looked = folders.map(dir => `\nLooked in: ${dir}`).join('')
    throw new Error(
      `no watched folder holds ${MOD}. Name the folder of its clone in ${DIRS}, in the ` +
        `environment or in the env block of ~/.claude/settings.json.${looked}`,
    )
  }
  return copies[0]
}

/** The version the folder holds, as `0.10.2 (06aec7e)`. */
const versionIn = dir =>
  `${readManifest(dir).version} (${git(dir, 'rev-parse', '--short=7', 'HEAD')})`

/**
 * Has every session that watches `dir` load the mod again, with nothing new to load: one
 * more line at the end of the manifest, then the manifest as it was, byte for byte.
 */
async function nudge(dir, wait) {
  const original = readFileSync(manifestOf(dir))
  writeFileSync(manifestOf(dir), Buffer.concat([original, Buffer.from('\n')]))
  try {
    await wait(HOLD_MS)
  } finally {
    writeFileSync(manifestOf(dir), original)
  }
}

/**
 * The command. What it takes from the machine can be given instead, for the tests: the
 * environment, the home folder, the wait and the printing.
 */
export async function main(args, io = {}) {
  const { env = process.env, home = homedir(), wait = sleep, print = console.log } = io
  const unknown = args.filter(arg => arg !== '--force')
  if (unknown.length > 0) throw new Error(`unknown option ${unknown.join(' ')}\n${USAGE}`)
  const force = args.includes('--force')

  // The process environment first, the user settings otherwise.
  let settings
  const setting = name => env[name] ?? (settings ??= userEnv(home))[name]

  const dir = watchedFolder(setting(DIRS), home)
  const changes = git(dir, 'status', '--porcelain')
  if (changes !== '') {
    throw new Error(`${dir} has local changes, so nothing was touched:\n${changes}`)
  }

  const before = versionIn(dir)
  git(dir, 'fetch', '--quiet')
  git(dir, 'merge', '--ff-only', '--quiet', '@{upstream}')
  const after = versionIn(dir)
  const isNew = after !== before

  if (isNew) print(`${MOD} in ${dir}: ${before} -> ${after}`)
  else if (force) print(`${MOD} in ${dir}: already at ${before}`)
  else print(`${MOD} in ${dir}: already at ${before}, nothing to load. --force loads it again.`)
  if (force) await nudge(dir, wait)
  const again = force ? ' again' : ''
  if (isNew || force) print(`Each session that watches this folder loads it${again} ${WHEN}`)
  if (setting(WATCH) !== '1') {
    print(
      `Note: ${WATCH} is not 1. Without it the sessions of the desktop app do not watch ` +
        'this folder: they keep the version they hold until they restart.',
    )
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`reload: ${error.message}`)
    process.exitCode = 1
  })
}
