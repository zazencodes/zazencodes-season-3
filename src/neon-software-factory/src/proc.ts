// Child processes: async commands with captured output, process groups that can be stopped as a whole.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

/** An expected failure with a message meant for the operator. */
export class FactoryError extends Error {}

export function fail(message: string): never {
  throw new FactoryError(message);
}

/** Thrown when a job's work is cancelled by a discard. */
export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export type Env = Record<string, string | undefined>;

export type ExecOptions = {
  cwd: string;
  env: Env;
  /** Receives stdout and stderr chunks as they arrive. */
  onOutput?: (chunk: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  input?: string;
};

export type ExecResult = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };

/** Start a command in its own process group so a cancel or timeout stops everything it started. */
export function startGroup(argv: string[], opts: { cwd: string; env: Env; stdio: any }): ChildProcess {
  const [cmd, ...args] = argv;
  return spawn(cmd, args, { cwd: opts.cwd, env: opts.env as NodeJS.ProcessEnv, stdio: opts.stdio, detached: true });
}

/**
 * Signal a whole process group. False if it is gone: ESRCH, or EPERM, which macOS returns for a group
 * whose processes have exited but are not yet reaped, and which a recycled id owned by another user gives.
 */
export function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error: any) {
    if (error.code === 'ESRCH' || error.code === 'EPERM') return false;
    throw error;
  }
}

/** SIGTERM a process group, then SIGKILL it if it is still there after `graceMs`. */
export async function stopGroup(pid: number, graceMs = 8000): Promise<boolean> {
  if (!signalGroup(pid, 'SIGTERM')) return false;
  const started = Date.now();
  while (signalGroup(pid, 0)) {
    if (Date.now() - started > graceMs) {
      signalGroup(pid, 'SIGKILL');
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return true;
}

export function exec(argv: string[], opts: ExecOptions): Promise<ExecResult> {
  if (opts.signal?.aborted) return Promise.reject(new Cancelled());
  return new Promise((resolve, reject) => {
    const child = startGroup(argv, { cwd: opts.cwd, env: opts.env, stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    child.stdout!.setEncoding('utf8').on('data', (c: string) => {
      stdout += c;
      opts.onOutput?.(c);
    });
    child.stderr!.setEncoding('utf8').on('data', (c: string) => {
      stderr += c;
      opts.onOutput?.(c);
    });
    if (opts.input !== undefined) child.stdin!.end(opts.input);
    const onAbort = () => {
      cancelled = true;
      if (child.pid) void stopGroup(child.pid);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          if (child.pid) void stopGroup(child.pid);
        }, opts.timeoutMs)
      : undefined;
    child.on('error', (error) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new FactoryError(`Could not start ${argv[0]}: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (cancelled) return reject(new Cancelled());
      if (timedOut) return reject(new FactoryError(`${argv.join(' ')} timed out after ${Math.round(opts.timeoutMs! / 1000)}s`));
      resolve({ code, signal, stdout, stderr });
    });
  });
}

/** The last lines of some output, for error messages. */
export function tail(text: string, lines = 25): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

/** Run a command; throw a FactoryError with the end of its output if it fails. Returns stdout. */
export async function run(argv: string[], opts: ExecOptions & { label?: string }): Promise<string> {
  const result = await exec(argv, opts);
  if (result.code !== 0) {
    const output = tail(`${result.stderr}\n${result.stdout}`);
    fail(`${opts.label ?? argv.join(' ')} failed (exit ${result.code ?? result.signal})${output.trim() ? `:\n${output}` : ''}`);
  }
  return result.stdout;
}
