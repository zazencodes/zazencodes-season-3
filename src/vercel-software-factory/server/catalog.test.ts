import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog } from './catalog.ts'

const model = { id: 'example/free', type: 'language', tags: ['tool-use'] }

test('catalog includes only selectable tool-capable language models', () => {
  assert.deepEqual(
    catalog([
      null,
      { ...model, type: 'evaluation' },
      { ...model, tags: [] },
      { ...model, id: 'bad id' },
      { ...model, name: 'Model', pricing: { input: '0', output: 0 } },
    ]),
    [{ id: model.id, name: 'Model', free: true }],
  )
  assert.throws(() => catalog([]))
})

test('missing, ambiguous and paid rates cannot qualify for Free only', () => {
  for (const pricing of [
    undefined,
    { input: '0' },
    { input: null, output: '' },
    { input: '0', output: '0.000001' },
    { input: 0, output: 0, request: '1' },
    { input: 0, output: 0, input_tiers: [{ price: 1 }] },
  ]) {
    assert.equal(catalog([{ ...model, pricing }])[0].free, false)
  }
})
