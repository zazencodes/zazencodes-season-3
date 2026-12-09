// Worker models end to end: Pi's model list over the API, saving factory/models.json as a commit on
// main, and each worker's Pi session running with its own model and thinking level.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Factory } from '../src/factory.ts';
import { MODELS_FILE } from '../src/models.ts';
import { startServer } from '../src/server.ts';
import { makeRepo, waitFor } from './helpers.ts';
import type { Fixture } from './helpers.ts';

let fx: Fixture;
let factory: Factory;
let server: Awaited<ReturnType<typeof startServer>>;
const BASE_PORT = 47500;
const DASHBOARD = 47499;
const api = `http://127.0.0.1:${DASHBOARD}`;

const git = (...args: string[]) => execFileSync('git', args, { cwd: fx.root, encoding: 'utf8' }).trim();
const saveModels = (body: unknown) => fetch(`${api}/api/models`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const modelsFile = () => JSON.parse(fs.readFileSync(path.join(fx.root, MODELS_FILE), 'utf8'));

before(async () => {
  fx = makeRepo({ basePort: BASE_PORT, dashboardPort: DASHBOARD });
  factory = new Factory(fx.root);
  server = await startServer(factory, DASHBOARD);
});

after(async () => {
  server.close();
  await factory.shutdown();
  fx.cleanup();
});

test('the picker gets every Pi model with the thinking levels it supports, and nothing else Pi reports', async () => {
  const res = await fetch(`${api}/api/pi-models`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.doesNotMatch(text, /sk-fixture-never-shown/);
  assert.deepEqual(JSON.parse(text), [
    { provider: 'fixture', id: 'model', name: 'Fixture Model', contextWindow: 128000, thinking: ['off'] },
    { provider: 'fixture', id: 'thinker', name: 'Fixture Thinker', contextWindow: 200000, thinking: ['off', 'minimal', 'low', 'medium', 'high'] },
    { provider: 'other', id: 'deep', name: 'Fixture Deep', contextWindow: 1000000, thinking: ['low', 'medium', 'high', 'xhigh', 'max'] },
  ]);
});

test('saving models writes factory/models.json and commits it to main; invalid models change nothing', async () => {
  const state = await (await fetch(`${api}/api/state`)).json();
  assert.deepEqual(state.models.default, { model: 'openai/gpt-6.2-sol', thinking: 'medium' });
  assert.deepEqual(state.workers, ['spec-writer', 'builder', 'reviewer-code-quality', 'reviewer-security', 'reviewer-edge-cases', 'video']);

  const models = structuredClone(state.models);
  models.workers.builder = { model: 'fixture/thinker', thinking: 'high' };
  models.workers['reviewer-security'] = { model: 'default', thinking: 'low' };
  const before = git('rev-parse', 'HEAD');
  const res = await saveModels(models);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), models);
  assert.deepEqual(modelsFile(), models);
  assert.equal(git('rev-parse', 'HEAD~1'), before);
  assert.equal(git('log', '-1', '--format=%s'), 'Set the factory models');
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n'), [MODELS_FILE]);
  assert.equal(git('status', '--porcelain'), '');

  // Saving the same models again is not a new commit.
  assert.equal((await saveModels(models)).status, 200);
  assert.equal(git('rev-parse', 'HEAD~1'), before);

  const bad = structuredClone(models);
  bad.workers.builder.thinking = 'huge';
  const refused = await saveModels(bad);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /workers\.builder\.thinking/);
  assert.deepEqual(modelsFile(), models);
});

test('each worker runs Pi with its own model and thinking level, and approvals still merge after a model change', async () => {
  const [j] = factory.submit([{ text: '# Model check\n\nUses per-worker models.' }]);
  const ready = await waitFor(`${j.id} ready`, () => ['ready', 'failed'].includes(factory.store.get(j.id).stage) && factory.store.get(j.id));
  assert.equal(ready.stage, 'ready', ready.error ?? '');
  const ran = (key: string) => {
    const s = ready.sessions.find((x) => x.key === key)!;
    return { model: s.model, thinking: s.thinking };
  };
  assert.deepEqual(ran('spec'), { model: 'openai/gpt-6.2-sol', thinking: 'medium' });
  assert.deepEqual(ran('builder-r1'), { model: 'fixture/thinker', thinking: 'high' });
  assert.deepEqual(ran('reviewer-security-r1'), { model: 'openai/gpt-6.2-sol', thinking: 'low' });
  assert.deepEqual(ran('reviewer-code-quality-r1'), { model: 'openai/gpt-6.2-sol', thinking: 'medium' });

  // What Pi itself was started with, as the fixture recorded it.
  const runs = fs.readFileSync(path.join(factory.store.jobDir(j.id), 'pi', 'builder.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === 'fixture-run');
  assert.deepEqual(runs.map((r) => [r.model, r.thinking]), [['fixture/thinker', 'high']]);

  await factory.approve(j.id);
  assert.equal(factory.store.get(j.id).stage, 'merged');
});

test('models are saved only while the main checkout is on the main branch', async () => {
  git('switch', '-q', '-c', 'elsewhere');
  try {
    const models = structuredClone(factory.models);
    models.default.thinking = 'high';
    const res = await saveModels(models);
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /on elsewhere, not main/);
    assert.equal(modelsFile().default.thinking, 'medium');
  } finally {
    git('switch', '-q', 'main');
  }
});

test('a factory without models.json refuses to start', () => {
  fs.rmSync(path.join(fx.root, MODELS_FILE));
  try {
    assert.throws(() => new Factory(fx.root), /No factory\/models\.json/);
  } finally {
    git('checkout', '--', MODELS_FILE);
  }
});
