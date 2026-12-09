// End to end with fixtures: a temporary Git repo, the fixture Pi and the fixture Neon CLI.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Factory } from '../src/factory.ts';
import type { Job } from '../src/jobs.ts';
import { startServer } from '../src/server.ts';
import { allFiles, makeRepo, waitFor } from './helpers.ts';
import type { Fixture } from './helpers.ts';

let fx: Fixture;
let factory: Factory;
const BASE_PORT = 47100;

const git = (...args: string[]) => execFileSync('git', args, { cwd: fx.root, encoding: 'utf8' }).trim();
const factoryBranches = () => git('for-each-ref', '--format=%(refname:short)', 'refs/heads/factory/');
const neonBranches = () => (fs.existsSync(fx.neonState) ? JSON.parse(fs.readFileSync(fx.neonState, 'utf8')).branches.map((b: any) => b.name) : ['main']);
const job = (id: string) => factory.store.get(id);
const settled = (id: string, stages: Job['stage'][]) => waitFor(`${id} in ${stages.join('/')}`, () => stages.includes(job(id).stage) && job(id), 60_000);

before(() => {
  fx = makeRepo({ basePort: BASE_PORT, dashboardPort: 47099 });
  process.env.FAKE_PI_CHANGES = 'second-feature:security';
  process.env.FAKE_PI_FAIL = 'provider-down:spec';
  factory = new Factory(fx.root);
});

after(async () => {
  await factory.shutdown();
  fx.cleanup();
});

test('four requests run concurrently through spec, setup, build, checks, review and preview', async () => {
  const jobs = factory.submit([
    { text: '# First feature\n\nA first change.', source: 'issues/001-first.md' },
    { text: '# Second feature\n\nGets a security finding in round 1.' },
    { text: '# Data feature\n\n[needs-migration] Adds a table.' },
    { text: '# Notes feature\n\ntouch-notes in NOTES.md.' },
  ]);
  assert.deepEqual(jobs.map((j) => j.id), ['001-first-feature', '002-second-feature', '003-data-feature', '004-notes-feature']);
  await Promise.all(jobs.map((j) => settled(j.id, ['ready', 'failed'])));

  for (const j of factory.store.all()) {
    assert.equal(j.stage, 'ready', `${j.id}: ${j.error}`);
    assert.match(j.neonBranchId ?? '', /^br-fixture-/);
    assert.ok(fs.existsSync(path.join(j.worktree, '.env')));
    assert.equal(git('-C', j.worktree, 'branch', '--show-current'), j.gitBranch);
    const res = await fetch(`http://localhost:${j.port}/health`);
    assert.equal(await res.text(), `ok factory/${j.id}`);
    assert.ok(j.spec?.startsWith('# '));
    assert.equal(j.port, BASE_PORT + j.number);
  }
  assert.deepEqual(neonBranches().sort(), ['factory/001-first-feature', 'factory/002-second-feature', 'factory/003-data-feature', 'factory/004-notes-feature', 'main']);

  // Rework: one reviewer asked for changes, the builder continued its own session, everyone passed in round 2.
  const second = job('002-second-feature');
  assert.equal(second.rounds.length, 2);
  assert.equal(second.rounds[0].reviews.security.verdict, 'CHANGES');
  assert.equal(second.rounds[1].reason, 'review');
  assert.deepEqual(Object.values(second.rounds[1].reviews).map((r) => r.verdict), ['PASS', 'PASS', 'PASS']);
  assert.match(second.rounds[1].build.summary ?? '', /continued session/);
  assert.deepEqual(second.sessions.map((s) => s.key), [
    'spec', 'builder-r1', 'reviewer-code-quality-r1', 'reviewer-security-r1', 'reviewer-edge-cases-r1',
    'builder-r2', 'reviewer-code-quality-r2', 'reviewer-security-r2', 'reviewer-edge-cases-r2',
  ].filter((k) => second.sessions.some((s) => s.key === k)));
  assert.ok(second.sessions.every((s) => s.status === 'done'));

  // The migration contract and the task database.
  assert.equal(job('003-data-feature').migration, 'migrations/003-data-feature.sql');
  assert.equal(job('001-first-feature').migration, null);
  assert.match(fs.readFileSync(path.join(job('003-data-feature').worktree, '.applied'), 'utf8'), /003-data-feature\.sql/);

  // Transcripts hold the prompt, tool activity and replies.
  const items = factory.store.transcript('001-first-feature', 'builder-r1');
  assert.deepEqual([...new Set(items.map((i) => i.type))].sort(), ['assistant', 'prompt', 'result', 'tool_call', 'tool_result']);
  const echo = items.find((i) => i.type === 'tool_result');
  assert.equal(echo?.type === 'tool_result' && echo.output, 'task database: ***');
});

test('no credential reaches a stored transcript, log or job record', () => {
  const leaks = allFiles(path.join(fx.root, '.factory/jobs'))
    .filter((f) => !f.includes(`${path.sep}pi${path.sep}`)) // Pi's own session files stay local and unserved
    .filter((f) => /npg_|fixture_owner:|main_owner:/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(leaks, []);
  assert.match(fs.readFileSync(factory.store.logFile('001-first-feature', 'checks-r1'), 'utf8'), /DATABASE_URL is \*\*\*\n/);
});

test('the dashboard API serves state and transcripts and refuses cross-origin writes', async () => {
  const server = await startServer(factory, 47099);
  try {
    const stateRes = await fetch('http://127.0.0.1:47099/api/state');
    const state = await stateRes.json();
    assert.equal(state.app, 'Tiny App');
    assert.equal(state.jobs.length, 4);
    const items = await (await fetch('http://127.0.0.1:47099/api/jobs/001-first-feature/sessions/spec')).json();
    assert.equal(items[0].type, 'prompt');
    const html = await (await fetch('http://127.0.0.1:47099/')).text();
    assert.match(html, /Software Factory/);
    assert.equal((await fetch('http://127.0.0.1:47099/fonts/plex-sans-400.woff2')).status, 200);
    const cross = await fetch('http://127.0.0.1:47099/api/jobs/001-first-feature/discard', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' });
    assert.equal(cross.status, 403);
    const form = await fetch('http://127.0.0.1:47099/api/jobs', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    assert.equal(form.status, 415);
    // DNS rebinding: a page on another name that resolves to 127.0.0.1 sends its own Host header.
    const rebinding = await new Promise<number>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: 47099, path: '/api/state', headers: { host: 'attacker.example:47099' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on('error', reject);
    });
    assert.equal(rebinding, 403);
    const issues = await (await fetch('http://127.0.0.1:47099/api/issues')).json();
    assert.deepEqual(issues.map((i: any) => i.path), ['issues/001-first.md']);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('concurrent approvals merge one at a time and apply migrations on main', async () => {
  await Promise.all([factory.approve('001-first-feature'), factory.approve('003-data-feature')]);
  for (const id of ['001-first-feature', '003-data-feature']) {
    const j = job(id);
    assert.equal(j.stage, 'merged', j.error ?? '');
    assert.ok(!fs.existsSync(j.worktree));
    assert.ok(!neonBranches().includes(j.neonBranch));
    assert.ok(fs.existsSync(path.join(fx.root, `features/${id}.md`)));
  }
  assert.equal(fs.readFileSync(path.join(fx.root, '.applied'), 'utf8'), '000_init.sql\n003-data-feature.sql\n');
  assert.match(git('log', '--merges', '--format=%s'), /Merge factory\/003-data-feature: Data feature\nMerge factory\/001-first-feature: First feature|Merge factory\/001-first-feature: First feature\nMerge factory\/003-data-feature: Data feature/);
  assert.equal(factoryBranches(), 'factory/002-second-feature\nfactory/004-notes-feature');
});

test('a conflicting approval is undone and stays visible; update from main resolves it', async () => {
  // A new job that edits NOTES.md too, approved first so 004 conflicts.
  const [rival] = factory.submit([{ text: '# Rival notes\n\ntouch-notes as well.' }]);
  await settled(rival.id, ['ready', 'failed']);
  await factory.approve(rival.id);
  assert.equal(job(rival.id).stage, 'merged');

  await assert.rejects(factory.approve('004-notes-feature'), /Conflicts with main in NOTES\.md/);
  const notes = job('004-notes-feature');
  assert.equal(notes.stage, 'ready');
  assert.match(notes.error ?? '', /Update from main/);
  assert.equal(git('status', '--porcelain'), '');
  assert.ok(await factory.previewUp(notes), 'the preview is still running');

  factory.update('004-notes-feature');
  await settled('004-notes-feature', ['ready', 'failed']);
  const updated = job('004-notes-feature');
  assert.equal(updated.stage, 'ready', updated.error ?? '');
  assert.equal(updated.rounds.at(-1)?.reason, 'update');
  await factory.approve('004-notes-feature');
  assert.equal(job('004-notes-feature').stage, 'merged');
  // The fixture resolves conflicts by keeping both sides.
  assert.equal(fs.readFileSync(path.join(fx.root, 'NOTES.md'), 'utf8'), `# Notes\n004-notes-feature\n${rival.id}\n`);
});

test('a failed model call fails the job visibly, and discard removes its resources', async () => {
  const [down] = factory.submit([{ text: '# Provider down\n\nThe spec session fails.' }]);
  const failed = await settled(down.id, ['failed', 'ready']);
  assert.equal(failed.stage, 'failed');
  assert.equal(failed.failedIn, 'spec');
  assert.match(failed.error ?? '', /simulated provider error/);
  await factory.discard(down.id);
  assert.equal(job(down.id).stage, 'discarded');

  await factory.discard('002-second-feature');
  const second = job('002-second-feature');
  assert.equal(second.stage, 'discarded');
  assert.ok(!fs.existsSync(second.worktree));
  assert.equal(factoryBranches(), '');
  assert.deepEqual(neonBranches(), ['main']);
  assert.equal(await factory.previewUp(second), false);
});

test('discarding a running job cancels its Pi session', async () => {
  const [slow] = factory.submit([{ text: '# Slow job\n\nslow-build, discarded mid-build.' }]);
  await waitFor('the builder session to run', () => job(slow.id).sessions.some((s) => s.key === 'builder-r1' && s.status === 'running'));
  await factory.discard(slow.id);
  const j = job(slow.id);
  assert.equal(j.stage, 'discarded');
  assert.equal(j.sessions.at(-1)?.status, 'failed');
  assert.equal(j.sessions.at(-1)?.error, 'Cancelled');
  assert.deepEqual(neonBranches(), ['main']);
});

test('a migration that edits history is refused', async () => {
  // The fixture builder only adds files, so break the contract by hand on a fresh job's branch.
  const [j] = factory.submit([{ text: '# Contract check\n\n[needs-migration] adds a table.' }]);
  await settled(j.id, ['ready', 'failed']);
  const wt = job(j.id).worktree;
  fs.appendFileSync(path.join(wt, 'migrations/000_init.sql'), '-- edited\n');
  execFileSync('git', ['commit', '-qam', 'edit history'], { cwd: wt });
  factory.update(j.id);
  const failed = await settled(j.id, ['failed', 'ready']);
  assert.equal(failed.stage, 'failed');
  assert.match(failed.error ?? '', /Migrations must stay versioned.*M migrations\/000_init\.sql/);
  await factory.discard(j.id);
});

test('a failed main migration undoes the merge and keeps the job open', async () => {
  const [j] = factory.submit([{ text: '# Migrating feature\n\n[needs-migration] for main.' }]);
  await settled(j.id, ['ready', 'failed']);
  const head = git('rev-parse', 'HEAD');
  const applied = path.join(fx.root, '.applied');
  const saved = fs.readFileSync(applied, 'utf8');
  fs.rmSync(applied);
  fs.mkdirSync(applied); // the stand-in database is now unreadable, so migrate fails
  try {
    await assert.rejects(factory.approve(j.id), /Migrating the main database failed, so the merge was undone/);
  } finally {
    fs.rmSync(applied, { recursive: true });
    fs.writeFileSync(applied, saved);
  }
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(job(j.id).stage, 'ready');
  await factory.approve(j.id);
  assert.equal(job(j.id).stage, 'merged');
});

test('a build that commits a credential is refused', async () => {
  const [j] = factory.submit([{ text: '# Leaky build\n\nleak-credential into a file.' }]);
  const failed = await settled(j.id, ['failed', 'ready']);
  assert.equal(failed.failedIn, 'build');
  assert.match(failed.error ?? '', /contains a credential/);
  assert.ok(!JSON.stringify(failed).includes('npg_'));
  await factory.discard(j.id);
});

test('a process the builder leaves on the job port is stopped before the preview starts', async () => {
  const [j] = factory.submit([{ text: '# Stray server\n\nleave-listener on the port.' }]);
  const done = await settled(j.id, ['ready', 'failed']);
  assert.equal(done.stage, 'ready', done.error ?? '');
  assert.ok(done.activity.some((a) => /left a process listening on port/.test(a.text)));
  const res = await fetch(`http://localhost:${done.port}/health`);
  assert.equal(await res.text(), `ok factory/${j.id}`);
  await factory.discard(j.id);
});

test('a request batch with an invalid request starts nothing', () => {
  const before = factory.store.all().length;
  assert.throws(() => factory.submit([{ text: '# Fine\n\nok' }, { text: '#' }]), /at least one line/);
  assert.equal(factory.store.all().length, before);
});

test('discarding a job whose Neon branch name was taken leaves the other branch alone', async () => {
  // Someone else's branch with the name the next job will want.
  const next = Math.max(...factory.store.all().map((j) => j.number)) + 1;
  const name = `factory/${String(next).padStart(3, '0')}-name-clash`;
  execFileSync('node', [path.join(import.meta.dirname, '../fixtures/fake-neon.ts'), 'branches', 'create', '--name', name, '--parent', 'main', '--no-secrets', '--output', 'json', '--project-id', 'fixture-project'], { env: process.env });
  const [j] = factory.submit([{ text: '# Name clash\n\nCollides on Neon.' }]);
  const failed = await settled(j.id, ['failed', 'ready']);
  assert.match(failed.error ?? '', /Neon branch .* already exists/);
  await factory.discard(j.id);
  assert.ok(neonBranches().includes(name), 'the other branch survives');
  assert.equal(factoryBranches(), '', 'the job still removed its own Git branch');
  const s = JSON.parse(fs.readFileSync(fx.neonState, 'utf8'));
  s.branches = s.branches.filter((b: any) => b.name !== name);
  fs.writeFileSync(fx.neonState, JSON.stringify(s));
});

test('clean removes every job and leftover branch', async () => {
  execFileSync('git', ['branch', 'factory/999-orphan'], { cwd: fx.root });
  await factory.clean(() => {});
  assert.equal(factoryBranches(), '');
  assert.deepEqual(factory.store.all(), []);
  assert.deepEqual(neonBranches(), ['main']);
});
