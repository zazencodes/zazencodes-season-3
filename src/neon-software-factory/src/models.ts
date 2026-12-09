// factory/models.json in the target repo: the Pi model and thinking level of every worker. It is
// committed with the factory. The dashboard's Models section edits it, and the factory commits each
// change to main so approvals keep a clean checkout. A worker set to "default" uses the system default.
//
// Pi's model list comes from Pi's RPC mode (pi-coding-agent docs/rpc.md, get_available_models): the
// same models Pi's own /model picker offers, each with the thinking levels it supports (docs/models.md,
// "Thinking Level Map").
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.ts';
import { FACTORY_DIR } from './config.ts';
import { FactoryError, fail, startGroup, stopGroup, tail } from './proc.ts';
import type { Env } from './proc.ts';

export const MODELS_FILE = path.join(FACTORY_DIR, 'models.json');
export const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Thinking = (typeof THINKING)[number];

export type Models = {
  default: { model: string; thinking: Thinking };
  workers: Record<string, { model: string; thinking: Thinking | 'default' }>;
};

/** A model Pi can run, as the dashboard's picker shows it. */
export type PiModel = { provider: string; id: string; name: string; contextWindow: number | null; thinking: Thinking[] };

const LIST_TIMEOUT_MS = 30_000;

/** Every worker the factory starts a Pi session for, in pipeline order. Session roles use these names. */
export function workerNames(config: Config): string[] {
  return ['spec-writer', 'builder', ...config.workflow.reviewers.map((r) => `reviewer-${r}`), 'video'];
}

/** The models a new install starts with: GPT Sol for everything, every worker on the default. */
export function initialModels(config: Config): Models {
  return {
    default: { model: 'openai/gpt-6.2-sol', thinking: 'medium' },
    workers: Object.fromEntries(workerNames(config).map((w) => [w, { model: 'default', thinking: 'default' }])),
  };
}

const isThinking = (v: unknown): v is Thinking => THINKING.includes(v as Thinking);
const isModel = (v: unknown) => typeof v === 'string' && v.trim() === v && v.length > 0;

/** Validate models.json against the workers this config runs, failing with every problem listed. */
export function validateModels(raw: any, config: Config, file = MODELS_FILE): Models {
  const problems: string[] = [];
  const levels = `one of ${THINKING.join(', ')}`;
  if (!isModel(raw?.default?.model) || raw.default.model === 'default') problems.push('default.model must be a Pi model (provider/id)');
  if (!isThinking(raw?.default?.thinking)) problems.push(`default.thinking must be ${levels}`);
  const workers = raw?.workers && typeof raw.workers === 'object' && !Array.isArray(raw.workers) ? raw.workers : null;
  if (!workers) problems.push('workers must be an object with one entry per worker');
  const names = workerNames(config);
  for (const name of names) {
    const w = workers?.[name];
    if (!w) {
      if (workers) problems.push(`workers.${name} is missing`);
      continue;
    }
    if (!isModel(w.model)) problems.push(`workers.${name}.model must be "default" or a Pi model (provider/id)`);
    if (!(w.thinking === 'default' || isThinking(w.thinking))) problems.push(`workers.${name}.thinking must be "default" or ${levels}`);
  }
  for (const name of Object.keys(workers ?? {})) {
    if (!names.includes(name)) problems.push(`workers.${name} is not a worker the factory runs (${names.join(', ')})`);
  }
  if (problems.length) fail(`${file} is invalid:\n  - ${problems.join('\n  - ')}`);
  // Rebuilt field by field, so nothing beyond these settings is ever written back.
  return {
    default: { model: raw.default.model, thinking: raw.default.thinking },
    workers: Object.fromEntries(names.map((n) => [n, { model: workers[n].model, thinking: workers[n].thinking }])),
  };
}

export function loadModels(root: string, config: Config): Models {
  const file = path.join(root, MODELS_FILE);
  if (!fs.existsSync(file)) fail(`No ${MODELS_FILE} in ${root}. \`software-factory init\` writes it; restore it from Git.`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  return validateModels(raw, config, file);
}

export const modelsJson = (models: Models) => JSON.stringify(models, null, 2) + '\n';

/** The model and thinking level a worker's Pi session runs with. */
export function resolveModel(models: Models, worker: string): { model: string; thinking: Thinking } {
  const w = models.workers[worker] ?? fail(`${MODELS_FILE} has no entry for the ${worker} worker`);
  return {
    model: w.model === 'default' ? models.default.model : w.model,
    thinking: w.thinking === 'default' ? models.default.thinking : w.thinking,
  };
}

/**
 * The thinking levels a model supports. Without reasoning only "off". A thinkingLevelMap entry set to
 * null hides a level; levels it leaves out follow Pi's default: the standard ones through "high".
 */
export function thinkingLevels(m: { reasoning?: boolean; thinkingLevelMap?: Record<string, string | null> }): Thinking[] {
  if (!m.reasoning) return ['off'];
  const map = m.thinkingLevelMap ?? {};
  return THINKING.filter((level) => (level in map ? map[level] !== null : level !== 'xhigh' && level !== 'max'));
}

/** Ask Pi for every model it can run: `pi --mode rpc` with the factory's Pi command and arguments. */
export function listPiModels(pi: Config['pi'], cwd: string, env: Env): Promise<PiModel[]> {
  const argv = [...pi.command, '--mode', 'rpc', '--no-session', ...pi.args];
  return new Promise((resolve, reject) => {
    const child = startGroup(argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    let stderr = '';
    let settled = false;
    const finish = (error: Error | null, models?: PiModel[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.pid) void stopGroup(child.pid, 2000);
      if (error) reject(error);
      else resolve(models!);
    };
    const timer = setTimeout(() => finish(new FactoryError(`Pi did not list its models within ${LIST_TIMEOUT_MS / 1000} seconds (${argv.join(' ')})`)), LIST_TIMEOUT_MS);

    // Strict JSONL: split on LF only (readline would also split on U+2028 inside strings).
    const consume = (line: string) => {
      const record = line.endsWith('\r') ? line.slice(0, -1) : line;
      if (!record.trim()) return;
      let event: any;
      try {
        event = JSON.parse(record);
      } catch {
        return finish(new FactoryError(`Unreadable output from Pi while listing models: ${record.slice(0, 200)}`));
      }
      if (event?.type !== 'response' || event.command !== 'get_available_models') return;
      if (!event.success) return finish(new FactoryError(`Pi could not list its models: ${event.error ?? 'no message'}`));
      const models: any[] = event.data?.models ?? [];
      finish(null, models.map((m) => ({
        provider: String(m.provider),
        id: String(m.id),
        name: String(m.name ?? m.id),
        contextWindow: Number.isFinite(m.contextWindow) ? m.contextWindow : null,
        thinking: thinkingLevels(m),
      })));
    };
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        consume(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    });
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-20_000);
    });
    child.on('error', (error) => finish(new FactoryError(`Could not start Pi (${pi.command.join(' ')}): ${error.message}`)));
    child.stdin!.on('error', (error) => finish(new FactoryError(`Pi closed its input before listing its models: ${error.message}`)));
    child.on('close', (code) => finish(new FactoryError(`Pi exited with ${code} before listing its models\n${tail(stderr, 10)}`)));
    // stdin stays open: Pi's RPC mode ends when its input does. The process group is stopped once Pi answers.
    child.stdin!.write(JSON.stringify({ type: 'get_available_models' }) + '\n');
  });
}
