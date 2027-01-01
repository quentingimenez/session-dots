// Tests of what people and agents read to set the mod, run by `node --test`: the README's
// tables and the `configure` skill, held to the settings that plugin.json declares.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const manifest = JSON.parse(read('.claude-plugin/plugin.json'))
const settings = manifest.userConfig
const readme = read('README.md')
const skill = read('skills/configure/SKILL.md')

/** Why the engine would refuse `value` for the setting `key`, or undefined when it takes it. */
function refusal(key, value) {
  const field = settings[key]
  if (field === undefined) return `${key} is no setting`
  if (typeof value !== field.type) return `${key} takes a ${field.type}`
  if (field.options && !field.options.includes(value)) return `${key} takes ${field.options}`
  if (value < field.min || value > field.max) return `${key} is out of its range`
  return undefined
}

test('the README has a table row for every setting', () => {
  const firstCells = readme
    .split('\n')
    .filter(line => line.startsWith('| `'))
    .map(line => line.split('|')[1])
    .join(' ')
  const missing = Object.keys(settings).filter(key => !firstCells.includes(`\`${key}\``))
  assert.deepEqual(missing, [])
})

test('the skill sets real settings, to values the engine takes', () => {
  const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map(match => JSON.parse(match[1]))
  const entries = blocks.flatMap(block => Object.entries(block.pluginConfigs ?? {}))
  assert.deepEqual(entries.map(([id]) => id), [manifest.name])
  const options = Object.entries(entries[0][1].options)
  assert.notEqual(options.length, 0)
  assert.deepEqual(options.map(([key, value]) => refusal(key, value)).filter(Boolean), [])
})
