// Factory mode end to end through the CLI, the way the factory-mode skill drives it: start in the
// background, submit, wait, status, approve, and stop, which refuses while jobs work unless forced.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { SKILL_PATHS } from '../src/init.ts';
import { makeRepo } from './helpers.ts';
import type { Fixture } from './helpers.ts';

let fx: Fixture;
const BIN = path.resolve(import.meta.dirname, '../bin/software-factory.ts');
const SKILL = path.resolve(import.meta.dirname, '../template/skills/factory-mode/SKILL.md');
const DASHBOARD = 47799;

const cli = (...args: string[]) => {
  const r = spawnSync(process.execPath, [BIN, ...args, '--repo', fx.root], { encoding: 'utf8', env: process.env, timeout: 120_000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const lockFile = () => path.join(fx.root, '.factory/serve.json');

before(() => {
  fx = makeRepo({ basePort: 47800, dashboardPort: DASHBOARD });
});

after(() => {
  if (fs.existsSync(lockFile())) cli('stop', '--force');
  fx.cleanup();
});

test('init installs the factory-mode skill for Claude Code and for other agents, committed with factory/', () => {
  for (const skill of SKILL_PATHS) {
    assert.equal(fs.readFileSync(path.join(fx.root, skill), 'utf8'), fs.readFileSync(SKILL, 'utf8'));
    assert.equal(execFileSync('git', ['ls-files', skill], { cwd: fx.root, encoding: 'utf8' }).trim(), skill);
  }
  assert.match(fs.readFileSync(SKILL, 'utf8'), /^---\nname: factory-mode\ndescription: /);
});

test('factory mode through the CLI: start, submit, wait, status, approve, and a stop that guards working jobs', () => {
  const started = cli('start');
  assert.equal(started.code, 0, started.err);
  assert.match(started.out, new RegExp(`dashboard  http://localhost:${DASHBOARD}`));
  assert.match(cli('start').out, /already running/);

  const submitted = cli('submit', '--text', 'CLI feature\n\nA change made through factory mode.');
  assert.equal(submitted.code, 0, submitted.err);
  assert.match(submitted.out, /started 001-cli-feature/);

  const waited = cli('wait', '001-cli-feature');
  assert.equal(waited.code, 0, waited.err);
  assert.match(waited.out, /001-cli-feature {2}waiting for your decision · preview http:\/\/localhost:47801/);
  assert.match(waited.out, /reviewers working in parallel/);

  const status = cli('status', '001-cli-feature');
  assert.equal(status.code, 0, status.err);
  for (const line of [/stage {8}ready/, /git branch {3}factory\/001-cli-feature/, /neon branch {2}factory\/001-cli-feature \(br-fixture-/, /preview {6}http:\/\/localhost:47801/, /round 1 {6}checks passed; code-quality PASS, security PASS, edge-cases PASS/]) {
    assert.match(status.out, line);
  }

  assert.equal(cli('approve', '001-cli-feature').code, 0);
  assert.match(cli('wait', '001-cli-feature').out, /001-cli-feature {2}merged as [0-9a-f]{8}/);

  assert.match(cli('submit', '--text', 'Slow job\n\nslow-build while the factory stops.').out, /started 002-slow-job/);
  const refused = cli('stop');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /still working[\s\S]*002-slow-job[\s\S]*stop --force/);
  assert.ok(fs.existsSync(lockFile()), 'still running after the refusal');

  const stopped = cli('stop', '--force');
  assert.equal(stopped.code, 0, stopped.err);
  assert.match(stopped.out, /has stopped/);
  assert.ok(!fs.existsSync(lockFile()));
  assert.match(cli('stop').out, /not running/);
  assert.match(cli('wait', '002-slow-job').err, /not running/);
});
