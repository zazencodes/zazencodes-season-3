// App previews: the target app started from a job's worktree, on the job's port, with the job's database.
//
// A preview is identified by its process group id plus the leader's start time, so a recycled pid
// belonging to some other program is never signalled.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import type { Config } from './config.ts';
import { fail, signalGroup, startGroup, stopGroup, tail } from './proc.ts';
import type { Env } from './proc.ts';
import { LineRedactor } from './redact.ts';
import type { Redactor } from './redact.ts';

export type PreviewProcess = { pid: number; started: string };

/** True when something accepts connections on the port, over IPv4 or IPv6 (localhost can be either). */
export async function portInUse(port: number): Promise<boolean> {
  const probe = (host: string) =>
    new Promise<boolean>((resolve) => {
      const socket = net.connect({ port, host });
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
      socket.once('timeout', () => {
        socket.destroy();
        resolve(false);
      });
    });
  const [v4, v6] = await Promise.all([probe('127.0.0.1'), probe('::1')]);
  return v4 || v6;
}

/** Pids listening on a TCP port (lsof ships with macOS and common Linux images). */
export function listeners(port: number): number[] {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  if (r.error) fail(`lsof is needed to find processes on port ${port}: ${r.error.message}`);
  if (r.status === 1) return []; // nothing listening
  if (r.status !== 0) fail(`lsof failed: ${r.stderr}`);
  return r.stdout.split('\n').filter(Boolean).map(Number);
}

/** The process start time as ps prints it, or null when the pid does not exist. */
export function processStart(pid: number): string | null {
  const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

export async function healthy(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false; // nothing answering yet
  }
}

/** Whether this exact preview process group is still alive. */
export function isRunning(p: PreviewProcess | null): p is PreviewProcess {
  return p !== null && signalGroup(p.pid, 0) && processStart(p.pid) === p.started;
}

/** Start the preview and wait until its health path answers. */
export async function startPreview(opts: {
  preview: Config['preview'];
  cwd: string;
  env: Env;
  port: number;
  logFile: string;
  redact: Redactor;
  signal?: AbortSignal;
}): Promise<PreviewProcess> {
  const { preview, port } = opts;
  if (await portInUse(port)) fail(`Port ${port} is already in use. Stop whatever is listening there and retry.`);
  const log = fs.createWriteStream(opts.logFile, { flags: 'a' });
  log.write(`$ ${preview.command.join(' ')}  (PORT=${port})\n`);
  const child = startGroup(preview.command, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const lines = new LineRedactor(opts.redact, (text) => {
    output = (output + text).slice(-20_000);
    log.write(text);
  });
  child.stdout!.on('data', (chunk: Buffer) => lines.push(chunk.toString('utf8')));
  child.stderr!.on('data', (chunk: Buffer) => lines.push(chunk.toString('utf8')));
  let exited: number | null | undefined;
  child.on('exit', (code) => (exited = code));
  child.on('close', () => {
    lines.end();
    log.end(`\n[preview exited with ${exited}]\n`);
  });
  const pid = child.pid ?? fail(`${preview.command.join(' ')} did not start`);
  const started = processStart(pid) ?? fail(`The preview exited immediately. See ${opts.logFile}`);
  child.unref();

  // Probe the same addresses the port check covers: 127.0.0.1 and ::1.
  const urls = [`http://127.0.0.1:${port}${preview.healthPath}`, `http://[::1]:${port}${preview.healthPath}`];
  const startedAt = Date.now();
  for (;;) {
    if ((await Promise.all(urls.map(healthy))).some(Boolean)) break;
    if (exited !== undefined) fail(`The preview exited (code ${exited}) before ${preview.healthPath} answered:\n${tail(output, 20)}`);
    if (opts.signal?.aborted) {
      await stopGroup(pid);
      fail('Cancelled');
    }
    if (Date.now() - startedAt > preview.startTimeoutSeconds * 1000) {
      await stopGroup(pid);
      fail(`${preview.healthPath} on port ${port} did not answer within ${preview.startTimeoutSeconds}s:\n${tail(output, 20)}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (exited !== undefined) fail(`The preview exited (code ${exited}); something else answered on port ${port}:\n${tail(output, 20)}`);
  return { pid, started };
}

export async function stopPreview(p: PreviewProcess | null): Promise<void> {
  if (isRunning(p)) await stopGroup(p.pid);
}
