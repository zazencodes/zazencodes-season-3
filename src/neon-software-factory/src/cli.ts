// software-factory: the command line. `serve` runs the runner and dashboard; `start` and `stop` run it in the
// background for factory mode (template/skills/factory-mode). The other job commands talk to the runner.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, styleText } from 'node:util';
import { STATE_DIR, loadConfig } from './config.ts';
import { Factory } from './factory.ts';
import { init } from './init.ts';
import { ACTIVE_STAGES, JobStore, VIDEO_ACTIVE } from './jobs.ts';
import type { Job } from './jobs.ts';
import { FactoryError, fail, tail } from './proc.ts';
import { startServer } from './server.ts';

const USAGE = `software-factory: a local software factory built on Pi and Neon

Usage (run inside the target repo, or pass --repo <dir>):
  software-factory init --name <app name>                            install factory/ into the repo
  software-factory serve                                             run the jobs and the dashboard
  software-factory start                                             run serve in the background (factory mode)
  software-factory stop [--force]                                    stop it; --force even while jobs work
  software-factory submit <issue.md>...                              start one job per issue file
  software-factory submit --text "<request>"                         start a job from a short request
  software-factory list                                              jobs, stages, branches, previews
  software-factory status <job>                                      one job: branches, preview, verdicts, error
  software-factory wait <job>...                                     follow jobs until each needs you or is done
  software-factory approve <job>                                     merge into main and migrate main
  software-factory discard <job>                                     remove the job's resources
  software-factory update <job>                                      merge main into the job and re-check
  software-factory approve-spec <job>                                continue after spec approval
  software-factory retry <job>                                       resume a failed job from its failed stage
  software-factory video <job>                                       record a video of the job's preview
  software-factory clean                                             discard everything (runner stopped)`;

const dim = (s: string) => styleText('dim', s);

function repoRoot(dir: string | undefined): string {
  const cwd = path.resolve(dir ?? '.');
  const out = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (out.status !== 0) fail(`${cwd} is not inside a Git repository`);
  return out.stdout.trim();
}

type Lockfile = { pid: number; port: number };
const lockPath = (root: string) => path.join(root, STATE_DIR, 'serve.json');

function runningServer(root: string): Lockfile | null {
  const file = lockPath(root);
  if (!fs.existsSync(file)) return null;
  const lock: Lockfile = JSON.parse(fs.readFileSync(file, 'utf8'));
  try {
    process.kill(lock.pid, 0);
    return lock;
  } catch {
    return null; // stale lock from a runner that died
  }
}

const NOT_RUNNING = 'The factory is not running. Start it with `software-factory start`.';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BIN = path.resolve(import.meta.dirname, '../bin/software-factory.ts');
const SERVE_LOG = (root: string) => path.join(root, STATE_DIR, 'serve.log');

async function post(root: string, route: string, body: unknown): Promise<any> {
  const server = runningServer(root) ?? fail(NOT_RUNNING);
  const res = await fetch(`http://127.0.0.1:${server.port}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (res.ok) return data;
  if (data.setupPrompt) fail(`${data.error}. Paste this prompt into your coding agent:\n\n${data.setupPrompt}`);
  fail(data.error ?? `HTTP ${res.status}`);
}

/** Take the runner lock atomically, replacing a stale one left by a runner that died. */
function lock(root: string, port: number) {
  fs.mkdirSync(path.dirname(lockPath(root)), { recursive: true });
  for (;;) {
    try {
      fs.writeFileSync(lockPath(root), JSON.stringify({ pid: process.pid, port }) + '\n', { flag: 'wx' });
      return;
    } catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
      const existing = runningServer(root);
      if (existing) fail(`A runner is already serving this repo (pid ${existing.pid}, http://localhost:${existing.port}).`);
      fs.rmSync(lockPath(root), { force: true });
    }
  }
}

async function serve(root: string) {
  const factory = new Factory(root);
  const port = factory.config.dashboard.port;
  lock(root, port);
  let server;
  try {
    await factory.recover();
    server = await startServer(factory, port);
  } catch (error) {
    fs.rmSync(lockPath(root), { force: true });
    throw error;
  }
  console.log(`software-factory  ${factory.config.app.name}  ${dim(root)}`);
  console.log(`dashboard         http://localhost:${port}`);
  console.log(`default model     ${factory.models.default.model} · ${factory.models.default.thinking}`);
  console.log(dim('Ctrl-C stops the runner, its Pi sessions and every preview.'));
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log(dim('\nstopping…'));
    server.close();
    await factory.shutdown();
    fs.rmSync(lockPath(root), { force: true });
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

/** `serve` in the background, its output in .factory/serve.log. Returns once the dashboard answers. */
async function start(root: string) {
  const config = loadConfig(root);
  const running = runningServer(root);
  if (running) return console.log(`The factory is already running.\ndashboard  http://localhost:${running.port}`);
  const log = SERVE_LOG(root);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.appendFileSync(log, `\n--- software-factory start ${new Date().toISOString()}\n`);
  const out = fs.openSync(log, 'a');
  const child = spawn(process.execPath, [BIN, 'serve', '--repo', root], { cwd: root, env: process.env, detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  let exit: number | null = null;
  child.on('exit', (code) => (exit = code ?? 1));
  child.unref();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (exit !== null) fail(`The factory stopped while starting (exit ${exit}). The end of ${path.relative(root, log)}:\n${tail(fs.readFileSync(log, 'utf8'), 15)}`);
    const lock = runningServer(root);
    if (lock?.pid === child.pid) {
      const up = await fetch(`http://127.0.0.1:${lock.port}/api/state`).then((r) => r.ok, () => false);
      if (up) {
        console.log(`The factory is running in the background (pid ${child.pid}). Its output goes to ${path.relative(root, log)}.`);
        return console.log(`dashboard  http://localhost:${config.dashboard.port}`);
      }
    }
    await sleep(200);
  }
  fail(`The factory did not answer within 60 seconds. The end of ${path.relative(root, log)}:\n${tail(fs.readFileSync(log, 'utf8'), 15)}`);
}

const working = (j: Job) => j.stage === 'queued' || ACTIVE_STAGES.includes(j.stage) || j.videos.some((v) => VIDEO_ACTIVE.includes(v.status));

/** Stop the runner. Working jobs would fail, so that takes --force. */
async function stop(root: string, force: boolean) {
  const running = runningServer(root);
  if (!running) return console.log('The factory is not running.');
  const busy = new JobStore(root).all().filter(working);
  if (busy.length && !force) {
    fail(`These jobs are still working, and stopping the factory now fails them:\n${busy.map((j) => `  ${j.id}  ${j.stage}`).join('\n')}\nRun \`software-factory stop --force\` to stop anyway.`);
  }
  process.kill(running.pid, 'SIGTERM');
  const deadline = Date.now() + 120_000;
  while (runningServer(root)) {
    if (Date.now() > deadline) fail(`The factory (pid ${running.pid}) is still running two minutes after being asked to stop.`);
    await sleep(200);
  }
  console.log('The factory has stopped: its Pi sessions and previews are stopped too.');
}

const SETTLED: Job['stage'][] = ['ready', 'spec-approval', 'failed', 'merged', 'discarded'];
const settled = (j: Job) => SETTLED.includes(j.stage) && !j.videos.some((v) => VIDEO_ACTIVE.includes(v.status));
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour12: false });

/** One job, from its record. Records are redacted when written, so this prints no credentials. */
function status(root: string, id: string) {
  const j = new JobStore(root).get(id);
  const rows: [string, string][] = [
    ['stage', j.stage === 'failed' ? `failed in ${j.failedIn}` : j.stage],
    ['worktree', j.worktree],
    ['git branch', j.gitBranch],
    ['neon branch', `${j.neonBranch}${j.neonBranchId ? ` (${j.neonBranchId})` : ''}`],
    ['preview', j.previewUrl],
  ];
  for (const r of j.rounds) {
    const reviews = Object.entries(r.reviews).map(([name, rv]) => `${name} ${rv.verdict}`).join(', ');
    rows.push([`round ${r.n}`, `checks ${r.checks.status}${reviews ? `; ${reviews}` : ''}`]);
  }
  const video = j.videos[j.videos.length - 1];
  if (video) rows.push(['video', `take ${video.n} ${video.status}${video.error ? `: ${video.error}` : ''}`]);
  if (j.migration) rows.push(['migration', j.migration]);
  if (j.mergeCommit) rows.push(['merge commit', j.mergeCommit]);
  if (j.error) rows.push(['error', j.error]);
  console.log(`${j.id}  ${j.title}`);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(13)}${v}`);
}

/** Follow jobs through the runner's event stream, printing each activity line, until every one settles. */
async function waitJobs(root: string, ids: string[]) {
  if (!ids.length) fail('wait needs one or more job ids');
  const store = new JobStore(root);
  for (const id of ids) store.get(id);
  const server = runningServer(root) ?? fail(NOT_RUNNING);
  const base = `http://127.0.0.1:${server.port}`;
  const printed = new Map<string, number>(); // job id -> activity lines printed
  const jobs = new Map<string, Job>();
  const show = (job: Job) => {
    if (!ids.includes(job.id)) return;
    jobs.set(job.id, job);
    const from = printed.get(job.id) ?? Math.max(0, job.activity.length - 1); // the latest line, then everything new
    for (const a of job.activity.slice(from)) console.log(`${clock(a.at)}  ${job.id}  ${a.level === 'error' ? 'ERROR ' : ''}${a.text}`);
    printed.set(job.id, job.activity.length);
  };
  const done = () => ids.every((id) => jobs.has(id) && settled(jobs.get(id)!));

  const controller = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: controller.signal });
  if (!res.ok || !res.body) fail(`The factory's event stream answered ${res.status}`);
  // Connected first, then the current state, so no change falls between the two.
  for (const job of (await (await fetch(`${base}/api/state`)).json()).jobs) show(job);
  try {
    if (!done()) {
      let buffer = '';
      const decoder = new TextDecoder();
      stream: for await (const chunk of res.body as any) {
        buffer += decoder.decode(chunk, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.+)$/m.exec(frame)?.[1];
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (event === 'job' && data) show(JSON.parse(data));
          if (done()) break stream;
        }
      }
      if (!done()) fail('The factory stopped while jobs were still working.');
    }
  } finally {
    controller.abort();
  }
  console.log('');
  for (const id of ids) {
    const j = jobs.get(id)!;
    const note = { ready: `waiting for your decision · preview ${j.previewUrl}`, 'spec-approval': 'waiting for spec approval', failed: `failed in ${j.failedIn}`, merged: `merged as ${j.mergeCommit?.slice(0, 8)}`, discarded: 'discarded' }[j.stage as string];
    console.log(`${id}  ${note}`);
  }
}

function list(root: string) {
  const jobs = new JobStore(root).all();
  if (!jobs.length) return console.log('No jobs.');
  const rows = jobs.map((j) => [j.id, j.stage, j.previewUrl, j.gitBranch, j.neonBranchId ?? '—', j.error ? j.error.split('\n')[0].slice(0, 60) : '']);
  const head = ['JOB', 'STAGE', 'PREVIEW', 'BRANCH', 'NEON BRANCH ID', 'ERROR'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  console.log(dim(head.map((h, i) => h.padEnd(widths[i])).join('  ').trimEnd()));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd());
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      repo: { type: 'string' },
      name: { type: 'string' },
      text: { type: 'string', multiple: true },
      force: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, ...args] = positionals;
  if (values.help || !command) return console.log(USAGE);
  const root = repoRoot(values.repo);

  switch (command) {
    case 'init': {
      if (!values.name) fail('init needs --name "<app name>", shown on the dashboard');
      const created = init(root, { name: values.name });
      console.log(`Installed the factory in ${root}:`);
      for (const f of created) console.log(`  ${f}`);
      console.log(`\nNext: review factory/factory.json and factory/models.json, commit, then turn on factory mode, or run ${styleText('bold', 'software-factory start')}.`);
      return;
    }
    case 'serve':
      return serve(root);
    case 'start':
      return start(root);
    case 'stop':
      return stop(root, values.force ?? false);
    case 'status':
      if (args.length !== 1) fail('status needs one job id');
      return status(root, args[0]);
    case 'wait':
      return waitJobs(root, args);
    case 'submit': {
      loadConfig(root);
      const requests = [
        ...args.map((file) => {
          const abs = path.resolve(file);
          if (!fs.existsSync(abs)) fail(`${file} does not exist`);
          return { text: fs.readFileSync(abs, 'utf8'), source: path.relative(root, abs) };
        }),
        ...(values.text ?? []).map((text) => ({ text, source: null })),
      ];
      if (!requests.length) fail('submit needs issue files or --text "<request>"');
      const { jobs } = await post(root, '/api/jobs', { requests });
      for (const id of jobs) console.log(`started ${id}`);
      return;
    }
    case 'list':
      return list(root);
    case 'approve':
    case 'discard':
    case 'update':
    case 'approve-spec':
    case 'retry':
    case 'video': {
      if (args.length !== 1) fail(`${command} needs one job id`);
      await post(root, `/api/jobs/${args[0]}/${command}`, {});
      console.log(`${command}: ${args[0]} accepted. Follow it with \`software-factory wait ${args[0]}\` or on the dashboard.`);
      return;
    }
    case 'clean': {
      const server = runningServer(root);
      if (server) fail(`Stop the runner first (pid ${server.pid}): clean removes what it manages.`);
      lock(root, 0); // keep a runner from starting while clean works
      try {
        const factory = new Factory(root);
        await factory.clean((line) => console.log(dim(`  ${line}`)));
        console.log('Clean: no jobs, worktrees or factory/* Git branches left, and every Neon branch the jobs created is deleted.');
      } finally {
        fs.rmSync(lockPath(root), { force: true });
      }
      return;
    }
    default:
      fail(`Unknown command ${command}\n\n${USAGE}`);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof FactoryError)) throw error;
  console.error(styleText('red', `✗ ${error.message}`, { stream: process.stderr }));
  process.exit(1);
}
