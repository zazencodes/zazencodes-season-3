// factory/.env end to end: its keys reach every Pi session, never the app's own commands, and never
// anything the factory stores or shows. A missing, committed or clashing factory/.env stops the factory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { PI_ENV_FILE } from '../src/config.ts';
import { Factory } from '../src/factory.ts';
import { allFiles, makeRepo, waitFor } from './helpers.ts';
import type { Fixture } from './helpers.ts';

let fx: Fixture;
const KEY = 'zz-provider-value-4242';
const git = (...args: string[]) => execFileSync('git', args, { cwd: fx.root, encoding: 'utf8' }).trim();
const piEnvFile = () => path.join(fx.root, PI_ENV_FILE);

before(() => {
  fx = makeRepo({ basePort: 47600, dashboardPort: 47599 });
});

after(() => fx.cleanup());

test('init writes factory/.env, and Git ignores it', () => {
  assert.match(fs.readFileSync(piEnvFile(), 'utf8'), /^# Environment for the factory's Pi sessions only/);
  assert.equal(git('ls-files', PI_ENV_FILE), '');
  assert.equal(git('status', '--porcelain'), '');
});

test('keys in factory/.env reach Pi but not the app, and are masked everywhere', async () => {
  fs.appendFileSync(piEnvFile(), `FACTORY_TEST_KEY=${KEY}\n`);
  const factory = new Factory(fx.root);
  try {
    const [j] = factory.submit([{ text: '# Key check\n\necho-provider-key from the builder.' }]);
    const done = await waitFor(`${j.id} ready`, () => ['ready', 'failed'].includes(factory.store.get(j.id).stage) && factory.store.get(j.id));
    assert.equal(done.stage, 'ready', done.error ?? '');

    const builder = factory.store.transcript(j.id, 'builder-r1');
    assert.ok(builder.some((i) => i.type === 'tool_result' && i.output === 'provider key: ***'), 'the builder saw the key, masked');
    assert.match(fs.readFileSync(factory.store.logFile(j.id, 'checks-r1'), 'utf8'), /provider key in checks: no/);
    const leaks = allFiles(path.join(fx.root, '.factory')).filter((f) => fs.readFileSync(f, 'utf8').includes(KEY));
    assert.deepEqual(leaks, []);
  } finally {
    await factory.shutdown();
  }
});

test('factory/.env may not set what workspace.env gives each job', () => {
  const before = fs.readFileSync(piEnvFile(), 'utf8');
  fs.appendFileSync(piEnvFile(), 'DATABASE_URL=postgresql://elsewhere/db\n');
  try {
    assert.throws(() => new Factory(fx.root), /factory\/\.env sets DATABASE_URL, which workspace\.env sets/);
  } finally {
    fs.writeFileSync(piEnvFile(), before);
  }
});

test('the factory refuses to start without factory/.env, or when Git would commit it', () => {
  const before = fs.readFileSync(piEnvFile(), 'utf8');
  fs.rmSync(piEnvFile());
  assert.throws(() => new Factory(fx.root), /Missing .*factory\/\.env/);
  fs.writeFileSync(piEnvFile(), before);

  const gitignore = path.join(fx.root, '.gitignore');
  const ignore = fs.readFileSync(gitignore, 'utf8');
  fs.writeFileSync(gitignore, ignore.split('\n').filter((l) => l !== '.env').join('\n'));
  try {
    assert.throws(() => new Factory(fx.root), /factory\/\.env is not ignored by Git/);
  } finally {
    fs.writeFileSync(gitignore, ignore);
  }
});
