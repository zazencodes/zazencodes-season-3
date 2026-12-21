import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { stages } from '../shared.ts'

const helper = join(import.meta.dirname, '../skill/software-factory/factory.mjs')
const mock = `globalThis.fetch = async (url, init) => Response.json({ id: 'job', body: JSON.parse(init.body) })`
function run(...args: string[]) {
  return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, helper, ...args], { encoding: 'utf8' })
}

test('submit only requests a public preview with an explicit option', () => {
  const base = { repo: '/repo', request: 'Document --preview' }
  const models = Object.fromEntries(stages.map(stage => [stage, ['example/primary', 'example/fallback']]))
  const json = JSON.stringify(models)
  function submit(...options: string[]) {
    const result = run('submit', base.repo, base.request, ...options)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout).body
  }
  assert.deepEqual(submit(), base)
  assert.deepEqual(submit(json), { ...base, models })
  assert.deepEqual(submit('--preview'), { ...base, preview: true })
  assert.deepEqual(submit(json, '--preview'), { ...base, models, preview: true })
  assert.deepEqual(submit('--preview', json), { ...base, models, preview: true })
  for (const args of [['--preview', '--preview'], ['--preview=true'], [json, json]]) {
    assert.equal(run('submit', base.repo, base.request, ...args).status, 1)
  }
})
