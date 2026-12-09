// Videos end to end with fixtures: the fake Pi drives fixtures/fake-agent-browser.ts, and
// fixtures/bin/ffmpeg stands in for ffmpeg. No browser starts and no video is encoded.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { VIDEO_GUIDE, VideoNotEnabled, setupPrompt, trimArgs } from '../src/video.ts';
import { Factory } from '../src/factory.ts';
import type { Job } from '../src/jobs.ts';
import { startServer } from '../src/server.ts';
import { FIXTURES, allFiles, makeRepo, waitFor } from './helpers.ts';
import type { Fixture } from './helpers.ts';

let fx: Fixture;
let factory: Factory;
const BASE_PORT = 47300;
const DASHBOARD = 47299;
const api = `http://127.0.0.1:${DASHBOARD}`;
let server: Awaited<ReturnType<typeof startServer>>;

const job = (id: string) => factory.store.get(id);
const ready = async (text: string): Promise<Job> => {
  const [j] = factory.submit([{ text }]);
  await waitFor(`${j.id} ready`, () => ['ready', 'failed'].includes(job(j.id).stage), 60_000);
  assert.equal(job(j.id).stage, 'ready', job(j.id).error ?? '');
  return job(j.id);
};
const take = (id: string) => job(id).videos.at(-1)!;
const settledTake = (id: string) => waitFor(`${id}'s video take to settle`, () => ['done', 'failed'].includes(take(id)?.status) && take(id), 30_000);
const post = (route: string) => fetch(`${api}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
const calls = (id: string) =>
  fs.readFileSync(path.join(fx.browserState, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((c) => c.session === `factory-${id}`);
/** Switch fixture faults on for one step. The factory copies its environment when it starts, so set them there. */
const withEnv = async (env: Record<string, string>, fn: () => Promise<void>) => {
  const factoryEnv = (factory as unknown as { env: Record<string, string | undefined> }).env;
  Object.assign(factoryEnv, env);
  try {
    await fn();
  } finally {
    for (const key of Object.keys(env)) delete factoryEnv[key];
  }
};

before(async () => {
  fx = makeRepo({ basePort: BASE_PORT, dashboardPort: DASHBOARD });
  factory = new Factory(fx.root);
  server = await startServer(factory, DASHBOARD);
});

after(async () => {
  await new Promise((r) => server.close(r));
  await factory.shutdown();
  fx.cleanup();
});

test('trimming caps pauses at a second and the setup prompt points at the guide', () => {
  const args = trimArgs('/d/001.raw.webm', '/d/001.mp4');
  assert.equal(args[0], 'ffmpeg');
  assert.equal(args.at(-1), '/d/001.mp4');
  assert.match(args[args.indexOf('-vf') + 1], /^mpdecimate,setpts='.*min\(PTS-PREV_INPTS,1\/TB\)\)',tpad=stop_mode=clone:stop_duration=2$/);
  assert.ok(fs.existsSync(VIDEO_GUIDE), 'docs/videos.md ships with the factory');
  assert.match(fs.readFileSync(VIDEO_GUIDE, 'utf8'), /^## Set up$/m);
  const prompt = setupPrompt('/work/my-app');
  assert.ok(prompt.includes(`Read the setup guide at ${VIDEO_GUIDE} and follow its "Set up" section.`));
  assert.ok(prompt.includes('The target repo is /work/my-app; its factory settings are in /work/my-app/factory/factory.json.'));
});

test('a video take records the ready preview, and the dashboard serves the video in byte ranges', async () => {
  const j = await ready('# Greeting\n\nShow a greeting.');
  assert.deepEqual(j.videos, []);
  assert.equal((await post(`/api/jobs/${j.id}/video`)).status, 202);
  const t = await settledTake(j.id);
  assert.equal(t.status, 'done', t.error ?? '');
  assert.equal(t.file, 'videos/001.mp4');
  assert.equal(t.commit, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: j.worktree, encoding: 'utf8' }).trim());
  assert.match(t.summary ?? '', /working in the preview/);
  const video = path.join(factory.store.jobDir(j.id), t.file);
  assert.deepEqual(fs.readFileSync(video), fs.readFileSync(path.join(FIXTURES, 'video.mp4')));
  assert.ok(!fs.existsSync(video.replace(/\.mp4$/, '.raw.webm')), 'the raw recording is removed after trimming');

  // The factory opens and records; Pi only drives the page in between; the browser is closed at the end.
  const raw = video.replace(/\.mp4$/, '.raw.webm');
  assert.deepEqual(calls(j.id).map((c) => c.args), [
    ['open', j.previewUrl], ['set', 'viewport', '1280', '800'], ['record', 'start', raw, '--fps', '30', '--cursor'],
    ['snapshot', '-i'], ['click', '@e1'], ['record', 'stop'], ['close'],
  ]);
  assert.ok(calls(j.id).every((c) => c.allowed === 'localhost,127.0.0.1'));
  const session = job(j.id).sessions.find((s) => s.key === 'video-1');
  assert.equal(session?.role, 'video');
  assert.equal(session?.status, 'done');
  const items = factory.store.transcript(j.id, 'video-1');
  assert.ok(items.some((i) => i.type === 'tool_call' && /snapshot -i$/.test(String((i.args as any).command))));

  // Byte ranges, a whole file, and a range past the end.
  const size = fs.statSync(video).size;
  const part = await fetch(`${api}/api/jobs/${j.id}/videos/1.mp4`, { headers: { range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-99/${size}`);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), fs.readFileSync(video).subarray(0, 100));
  const whole = await fetch(`${api}/api/jobs/${j.id}/videos/1.mp4`);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/mp4');
  assert.equal((await whole.arrayBuffer()).byteLength, size);
  assert.equal((await fetch(`${api}/api/jobs/${j.id}/videos/1.mp4`, { headers: { range: `bytes=${size}-` } })).status, 416);
  assert.equal((await fetch(`${api}/api/jobs/${j.id}/videos/7.mp4`)).status, 409);

  // Recording again adds a take that supersedes the first; both stay.
  assert.equal((await post(`/api/jobs/${j.id}/video`)).status, 202);
  const second = await waitFor('take 2', () => job(j.id).videos.length === 2 && take(j.id).status === 'done' && take(j.id));
  assert.equal(second.file, 'videos/002.mp4');
  assert.deepEqual(job(j.id).videos.map((d) => d.status), ['done', 'done']);
  assert.ok(fs.existsSync(path.join(factory.store.jobDir(j.id), 'videos/001.mp4')));
  assert.ok(job(j.id).activity.some((a) => /take 2 is ready; it supersedes take 1/.test(a.text)));
  assert.equal(job(j.id).stage, 'ready');
});

test('while videos are off, recording answers with the setup prompt and leaves the job alone', async () => {
  const j = factory.store.all().find((x) => x.stage === 'ready')!;
  const takes = j.videos.length;
  factory.config.video.enabled = false;
  try {
    const res = await post(`/api/jobs/${j.id}/video`);
    assert.equal(res.status, 412);
    assert.deepEqual(await res.json(), { error: 'Videos are not set up here', setupPrompt: setupPrompt(fx.root) });
    assert.throws(() => factory.recordVideo(j.id), (e: Error) => e instanceof VideoNotEnabled && /video\.enabled is false/.test(e.message));
  } finally {
    factory.config.video.enabled = true;
  }
  assert.equal(job(j.id).videos.length, takes, 'no take was started');
});

test('a failed take leaves the job ready, without a partial video or an open browser', async () => {
  const j = await ready('# Fragile video\n\nTakes fail in several ways.');
  const failWith = async (env: Record<string, string>, pattern: RegExp) =>
    withEnv(env, async () => {
      await factory.recordVideo(j.id);
      const t = await settledTake(j.id);
      assert.equal(t.status, 'failed');
      assert.match(t.error ?? '', pattern);
      assert.ok(!fs.existsSync(path.join(factory.store.jobDir(j.id), t.file)));
      assert.ok(!fs.existsSync(path.join(fx.browserState, `factory-${j.id}.json`)), 'the browser was closed');
      assert.equal(job(j.id).stage, 'ready');
    });
  await failWith({ FAKE_PI_FAIL: 'fragile-video:video-1' }, /simulated provider error/);
  await failWith({ FAKE_AGENT_BROWSER_FAIL: 'open' }, /open http:\/\/localhost:\d+ failed:\n✗ simulated open failure/);
  await failWith({ FAKE_FFMPEG_FAIL: '1' }, /ffmpeg could not trim the recording:\nsimulated ffmpeg failure/);
  // agent-browser gone after setup: the take fails with the error from starting it.
  const command = factory.config.video.command;
  factory.config.video.command = [path.join(fx.root, 'no-such-agent-browser')];
  try {
    await failWith({}, /Could not start .*no-such-agent-browser/);
  } finally {
    factory.config.video.command = command;
  }
  assert.deepEqual(job(j.id).videos.map((d) => d.status), ['failed', 'failed', 'failed', 'failed']);
  assert.equal(job(j.id).sessions.find((s) => s.key === 'video-1')?.status, 'failed');

  // A failed take does not hold up the decision.
  await factory.approve(j.id);
  assert.equal(job(j.id).stage, 'merged');
});

test('a video session that changes the worktree fails its take', async () => {
  const j = await ready('# Meddling video\n\nvideo-edits while recording.');
  await factory.recordVideo(j.id);
  const t = await settledTake(j.id);
  assert.equal(t.status, 'failed');
  assert.match(t.error ?? '', /The video session changed the worktree \(features\/video-edit\.md\)/);
  await factory.discard(j.id);
});

test('approve and update wait for a running take, and discard stops it', async () => {
  const j = await ready('# Long video\n\nslow-video while recording.');
  await factory.recordVideo(j.id);
  await waitFor('the take to record', () => take(j.id).status === 'recording');
  assert.throws(() => factory.approve(j.id), /Video take 1 of .* is recording\. Wait for it to finish before approving it/);
  assert.throws(() => factory.update(j.id), /Wait for it to finish before updating it from main/);
  assert.throws(() => factory.recordVideo(j.id), /Wait for it to finish before recording another take/);
  await factory.discard(j.id);
  assert.equal(job(j.id).stage, 'discarded');
  assert.equal(take(j.id).status, 'failed');
  assert.equal(take(j.id).error, 'Cancelled');
  assert.ok(!fs.existsSync(path.join(fx.browserState, `factory-${j.id}.json`)), 'the browser was closed');
});

test('recordEveryJob records each job as soon as its preview is ready', async () => {
  factory.config.video.recordEveryJob = true;
  try {
    const j = await ready('# Automatic video\n\nRecorded without asking.');
    const t = await settledTake(j.id);
    assert.equal(t.status, 'done', t.error ?? '');
  } finally {
    factory.config.video.recordEveryJob = false;
  }
});

test('no credential reaches a video transcript, log or job record', async () => {
  const j = await ready('# Curious video\n\nvideo-reads-env while recording.');
  await factory.recordVideo(j.id);
  assert.equal((await settledTake(j.id)).status, 'done');
  const env = factory.store.transcript(j.id, 'video-1').find((i) => i.type === 'tool_result' && i.name === 'read');
  assert.match(env?.type === 'tool_result' ? env.output : '', /DATABASE_URL="\*\*\*"/);
  const leaks = allFiles(factory.store.jobDir(j.id))
    .filter((f) => !f.includes(`${path.sep}pi${path.sep}`) && !f.endsWith('.mp4'))
    .filter((f) => /npg_|fixture_owner:|main_owner:/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(leaks, []);
});

test('a take the factory stopped in the middle of is marked failed on restart', async () => {
  const j = factory.store.all().find((x) => x.stage === 'ready')!;
  await new Promise((r) => server.close(r));
  await factory.shutdown();
  const file = path.join(factory.store.jobDir(j.id), 'job.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  record.videos.push({ n: record.videos.length + 1, file: 'videos/009.mp4', session: 'video-9', status: 'recording', commit: null, startedAt: new Date().toISOString(), endedAt: null, summary: null, error: null });
  fs.writeFileSync(file, JSON.stringify(record));
  factory = new Factory(fx.root);
  await factory.recover();
  server = await startServer(factory, DASHBOARD);
  assert.equal(take(j.id).status, 'failed');
  assert.match(take(j.id).error ?? '', /The factory stopped while video take \d+ was recording/);
});
