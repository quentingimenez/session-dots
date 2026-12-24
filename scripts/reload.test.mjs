// Tests of scripts/reload.mjs, run by `node --test`. Each one works on real git repositories
// made in a temporary folder: an upstream repository, and a clone of it that plays the
// folder the sessions watch.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { HOLD_MS, main } from './reload.mjs'

const SCRIPT = fileURLToPath(new URL('./reload.mjs', import.meta.url))
const DIRS = 'CLAUDE_CODE_PLUGIN_DIRS'
const WATCH = 'CLAUDE_CODE_PLUGIN_DIR_WATCH'

const tmp = mkdtempSync(join(tmpdir(), 'dots-reload-'))
after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }))

// Every git here, the one the command runs included, reads nothing of this machine's own
// configuration: no hook, no signing, no line-ending conversion. It speaks English.
writeFileSync(join(tmp, 'gitconfig'), '')
Object.assign(process.env, {
  LC_ALL: 'C',
  GIT_CONFIG_GLOBAL: join(tmp, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
})

const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trimEnd()
const head = dir => git(dir, 'rev-parse', 'HEAD')
const short = dir => git(dir, 'rev-parse', '--short=7', 'HEAD')
const clone = (from, to) => execFileSync('git', ['clone', '--quiet', from, to])

const manifestOf = dir => join(dir, '.claude-plugin', 'plugin.json')
const moduleOf = dir => join(dir, 'hooks', 'register.ts')
const manifest = (version, name = 'session-dots') =>
  `${JSON.stringify({ name, version }, null, 2)}\n`

/** A folder that holds a mod's manifest, and no repository. */
function modFolder(dir, name) {
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true })
  writeFileSync(manifestOf(dir), manifest('1.0.0', name))
}

let cases = 0
/** An upstream repository at 1.0.0, and `watched`, a clone of it. */
function repos() {
  const root = join(tmp, `case-${++cases}`)
  const upstream = join(root, 'upstream')
  const watched = join(root, 'watched')
  modFolder(upstream, 'session-dots')
  mkdirSync(join(upstream, 'hooks'))
  writeFileSync(moduleOf(upstream), 'export const register = () => {}\n')
  git(upstream, 'init', '--quiet', '--initial-branch=main')
  git(upstream, 'add', '.')
  git(upstream, 'commit', '--quiet', '-m', 'chore: release 1.0.0')
  clone(upstream, watched)
  return { root, upstream, watched }
}

function release(upstream, version) {
  writeFileSync(manifestOf(upstream), manifest(version))
  git(upstream, 'commit', '--quiet', '-am', `chore: release ${version}`)
}

/** What a session reads: the folder to watch and the switch that makes it watch. */
const watching = dir => ({ [DIRS]: dir, [WATCH]: '1' })

/** The report's last line: when the sessions load what the folder now holds. */
const loads = (again = '') =>
  `Each session that watches this folder loads it${again} within about half a minute, ` +
  'or at the end of its turn if it is busy.'

/**
 * Runs the command as `node scripts/reload.mjs ...args` would, with what it takes from the
 * machine given here instead: the environment, the home folder, the wait, the printing.
 */
async function run(args, { env = {}, home = join(tmp, 'nobody'), wait = async () => {} } = {}) {
  const lines = []
  const waits = []
  await main(args, {
    env,
    home,
    wait: async ms => {
      waits.push(ms)
      await wait(ms)
    },
    print: line => lines.push(line),
  })
  return { out: lines.join('\n'), waits }
}

test('a new version upstream is fast-forwarded into the watched folder', async () => {
  const { upstream, watched } = repos()
  const before = short(watched)
  release(upstream, '1.0.1')

  const { out, waits } = await run([], { env: watching(watched) })

  assert.equal(head(watched), head(upstream))
  assert.equal(
    out,
    `session-dots in ${watched}: 1.0.0 (${before}) -> 1.0.1 (${short(upstream)})\n${loads()}`,
  )
  // The new files make the sessions load the mod again: the manifest gets no extra line.
  assert.deepEqual(waits, [])
})

test('with nothing new upstream no file is written, and the report says how to reload anyway', async () => {
  const { watched } = repos()
  const written = statSync(manifestOf(watched)).mtimeMs

  const { out, waits } = await run([], { env: watching(watched) })

  assert.deepEqual(waits, [])
  assert.equal(statSync(manifestOf(watched)).mtimeMs, written)
  assert.equal(
    out,
    `session-dots in ${watched}: already at 1.0.0 (${short(watched)}), nothing to load. ` +
      '--force loads it again.',
  )
})

test('--force with nothing new adds a line to the manifest, holds it, then puts the manifest back', async () => {
  const { watched } = repos()
  const original = readFileSync(manifestOf(watched))
  let held

  const { out, waits } = await run(['--force'], {
    env: watching(watched),
    wait: async () => {
      held = readFileSync(manifestOf(watched))
    },
  })

  assert.deepEqual(waits, [HOLD_MS])
  assert.deepEqual(held, Buffer.concat([original, Buffer.from('\n')]))
  assert.deepEqual(readFileSync(manifestOf(watched)), original)
  assert.equal(git(watched, 'status', '--porcelain'), '')
  assert.equal(
    out,
    `session-dots in ${watched}: already at 1.0.0 (${short(watched)})\n${loads(' again')}`,
  )
})

test('the line of --force stays long enough for an idle session to see it', () => {
  // Measured on Claude Code 2.1.356: a session that hears of the change as it happens loads
  // the mod again when the line stays half a second. The hold keeps twice that at least.
  assert.ok(HOLD_MS >= 1000, `${HOLD_MS} ms`)
})

test('--force after an update still asks the sessions to load the mod again', async () => {
  const { upstream, watched } = repos()
  const before = short(watched)
  release(upstream, '1.0.1')

  const { out, waits } = await run(['--force'], { env: watching(watched) })

  assert.equal(head(watched), head(upstream))
  assert.deepEqual(waits, [HOLD_MS])
  assert.equal(readFileSync(manifestOf(watched), 'utf8'), manifest('1.0.1'))
  assert.equal(
    out,
    `session-dots in ${watched}: 1.0.0 (${before}) -> 1.0.1 (${short(upstream)})\n` +
      loads(' again'),
  )
})

test('a wait that fails still puts the manifest back', async () => {
  const { watched } = repos()
  const original = readFileSync(manifestOf(watched))
  const interrupted = async () => {
    throw new Error('interrupted')
  }

  await assert.rejects(run(['--force'], { env: watching(watched), wait: interrupted }), /interrupted/)

  assert.deepEqual(readFileSync(manifestOf(watched)), original)
})

test('local changes in the watched folder stop it before anything moves', async () => {
  const { upstream, watched } = repos()
  release(upstream, '1.0.1')
  const at = head(watched)
  writeFileSync(moduleOf(watched), '// edited in place\n')

  await assert.rejects(
    run(['--force'], { env: watching(watched) }),
    /has local changes, so nothing was touched:\n M hooks\/register\.ts/,
  )

  assert.equal(head(watched), at)
  assert.equal(readFileSync(moduleOf(watched), 'utf8'), '// edited in place\n')
  assert.equal(readFileSync(manifestOf(watched), 'utf8'), manifest('1.0.0'))
})

test('a file git does not know counts as a local change', async () => {
  const { upstream, watched } = repos()
  release(upstream, '1.0.1')
  const at = head(watched)
  writeFileSync(join(watched, 'notes.txt'), 'kept by hand\n')

  await assert.rejects(run([], { env: watching(watched) }), /\?\? notes\.txt/)

  assert.equal(head(watched), at)
})

test('a watched folder that cannot fast-forward is left as it is', async () => {
  const { upstream, watched } = repos()
  writeFileSync(moduleOf(watched), '// a commit made in place\n')
  git(watched, 'commit', '--quiet', '-am', 'chore: commit in place')
  const at = head(watched)
  release(upstream, '1.0.1')
  const original = readFileSync(manifestOf(watched))

  await assert.rejects(run(['--force'], { env: watching(watched) }), error => {
    // What git said, and nothing around it.
    const [first, second] = error.message.split('\n')
    assert.equal(first, `git merge --ff-only --quiet @{upstream} failed in ${watched}:`)
    assert.match(second, /^(hint|fatal): /)
    assert.match(error.message, /\nfatal: Not possible to fast-forward, aborting\.$/)
    return true
  })

  assert.equal(head(watched), at)
  assert.deepEqual(readFileSync(manifestOf(watched)), original)
  assert.equal(git(watched, 'status', '--porcelain'), '')
})

test('without git, the error says that git could not be started', async () => {
  const { root, watched } = repos()
  mkdirSync(join(root, 'no-programs'))
  const path = process.env.PATH
  process.env.PATH = join(root, 'no-programs')
  try {
    await assert.rejects(run([], { env: watching(watched) }), {
      message: /^git status --porcelain failed in .*watched:\n.*ENOENT/,
    })
  } finally {
    process.env.PATH = path
  }
})

test('the watched copy is found among other folders, whatever they hold', async () => {
  const { root, upstream, watched } = repos()
  release(upstream, '1.0.1')
  modFolder(join(root, 'other-mod'), 'other-mod')
  mkdirSync(join(root, 'not-a-mod'))
  const list = [join(root, 'other-mod'), join(root, 'not-a-mod'), join(root, 'missing'), watched]

  await run([], { env: watching(list.join(delimiter)) })

  assert.equal(head(watched), head(upstream))
})

test('an empty entry of the list does not name the folder the command runs from', async () => {
  const { root, upstream, watched } = repos()
  const here = join(root, 'other-copy')
  clone(upstream, here)
  release(upstream, '1.0.1')
  const from = process.cwd()
  process.chdir(here)
  try {
    await run([], { env: watching(`${delimiter}${watched}${delimiter}`) })
  } finally {
    process.chdir(from)
  }

  assert.equal(head(watched), head(upstream))
  assert.notEqual(head(here), head(upstream))
})

test('a folder written from home is found', async () => {
  const { root, upstream } = repos()
  const home = join(root, 'home')
  clone(upstream, join(home, 'mods', 'session-dots'))
  release(upstream, '1.0.1')

  await run([], { env: watching('~/mods/session-dots'), home })

  assert.equal(head(join(home, 'mods', 'session-dots')), head(upstream))
})

test('a ~ that does not start the path is part of a name', async () => {
  const { root, upstream } = repos()
  const watched = join(root, 'kept~', 'session-dots')
  clone(upstream, watched)
  release(upstream, '1.0.1')

  await run([], { env: watching(watched), home: join(root, 'home') })

  assert.equal(head(watched), head(upstream))
})

/** A home folder whose user settings hold `env`. */
function homeWith(root, env) {
  const home = join(root, 'home')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', env }))
  return home
}

test('with nothing in the environment, the user settings name the folder and the switch', async () => {
  const { root, upstream, watched } = repos()
  release(upstream, '1.0.1')

  const { out } = await run([], { env: {}, home: homeWith(root, watching(watched)) })

  assert.equal(head(watched), head(upstream))
  assert.doesNotMatch(out, new RegExp(WATCH))
})

test('the environment wins over the user settings', async () => {
  const { root, upstream, watched } = repos()
  const other = join(root, 'other-copy')
  clone(upstream, other)
  release(upstream, '1.0.1')
  const at = head(other)

  await run([], { env: watching(watched), home: homeWith(root, { [DIRS]: other, [WATCH]: '0' }) })

  assert.equal(head(watched), head(upstream))
  assert.equal(head(other), at)
})

test('user settings that cannot be read are an error that names the file', async () => {
  const { root } = repos()
  const home = join(root, 'home')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), '{ "env": ')

  await assert.rejects(run([], { env: {}, home }), /cannot read .*settings\.json: .+/)
})

test('no watched copy of the mod is an error that says what to set', async () => {
  const { root } = repos()
  modFolder(join(root, 'other-mod'), 'other-mod')

  mkdirSync(join(root, 'not-a-mod'))
  const what =
    `no watched folder holds session-dots. Name the folder of its clone in ${DIRS}, in the ` +
    'environment or in the env block of ~/.claude/settings.json.'
  const looked = [join(root, 'other-mod'), join(root, 'not-a-mod')]

  await assert.rejects(run([], { env: {} }), { message: what })
  await assert.rejects(run([], { env: { [DIRS]: looked.join(delimiter) } }), {
    message: `${what}\nLooked in: ${looked[0]}\nLooked in: ${looked[1]}`,
  })
})

test('two watched copies of the mod are refused, both named', async () => {
  const { root, upstream, watched } = repos()
  const other = join(root, 'other-copy')
  clone(upstream, other)
  release(upstream, '1.0.1')
  const at = head(watched)

  await assert.rejects(run([], { env: watching([watched, other].join(delimiter)) }), {
    message: `2 watched folders hold session-dots, keep one:\n${watched}\n${other}`,
  })

  assert.equal(head(watched), at)
  assert.equal(head(other), at)
})

test('a watch switch that is not on is pointed out', async () => {
  const { watched } = repos()

  const unset = await run([], { env: { [DIRS]: watched } })
  const off = await run([], { env: { [DIRS]: watched, [WATCH]: '0' } })
  const on = await run([], { env: watching(watched) })

  const note =
    `\nNote: ${WATCH} is not 1. Without it the sessions of the desktop app do not watch ` +
    'this folder: they keep the version they hold until they restart.'
  assert.ok(unset.out.endsWith(note), unset.out)
  assert.ok(off.out.endsWith(note), off.out)
  assert.doesNotMatch(on.out, new RegExp(WATCH))
})

/** The command as a shell runs it. */
const shell = (args, env) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' })

test('from a shell, it prints its report and ends with 0', () => {
  const { upstream, watched } = repos()
  release(upstream, '1.0.1')

  const done = shell([], watching(watched))

  assert.equal(done.stderr, '')
  assert.match(done.stdout, /1\.0\.0 \(.+\) -> 1\.0\.1/)
  assert.equal(done.status, 0)
  assert.equal(head(watched), head(upstream))
})

test('from a shell, an option it does not know ends with 1 before anything moves', () => {
  const { upstream, watched } = repos()
  release(upstream, '1.0.1')
  const at = head(watched)

  const done = shell(['--force', '--frce', '-x'], watching(watched))

  assert.equal(done.status, 1)
  assert.equal(
    done.stderr,
    'reload: unknown option --frce -x\nusage: node scripts/reload.mjs [--force]\n',
  )
  assert.equal(done.stdout, '')
  assert.equal(head(watched), at)
})

test('from a shell, what git says of a failure is printed once', () => {
  const { upstream, watched } = repos()
  writeFileSync(moduleOf(watched), '// a commit made in place\n')
  git(watched, 'commit', '--quiet', '-am', 'chore: commit in place')
  release(upstream, '1.0.1')

  const done = shell([], watching(watched))

  assert.equal(done.status, 1)
  assert.match(done.stderr, /^reload: git merge --ff-only /)
  assert.equal(done.stderr.match(/fatal: /g).length, 1, done.stderr)
  assert.equal(done.stdout, '')
})

test('imported by another program, it runs nothing', () => {
  // No folder to find, should it run all the same.
  const env = { ...process.env, [DIRS]: '' }
  const load = `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)})`

  const done = spawnSync(process.execPath, ['--input-type=module', '-e', load], {
    env,
    encoding: 'utf8',
  })

  assert.equal(done.stderr, '')
  assert.equal(done.stdout, '')
  assert.equal(done.status, 0)
})
