// factory/factory.json in the target repo: every setting the factory uses, with no hidden defaults.
// `software-factory init` writes it; workflow.md in the same folder documents each field.
// The Pi model of each worker lives beside it in factory/models.json (src/models.ts).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { fail } from './proc.ts';

export type Command = string[];

export type Config = {
  app: { name: string };
  mainBranch: string;
  worktreeDir: string; // relative to the repo root
  issuesDir: string;
  dashboard: { port: number };
  pi: { command: Command; args: string[]; timeoutMinutes: number };
  neon: {
    command: Command;
    projectIdEnv: string;
    parentBranch: string;
    expiresInDays: number;
    connectionStringArgs: string[];
  };
  workspace: { env: Record<string, string>; setup: Command[] };
  migrations: { dir: string; command: Command };
  checks: { name: string; command: Command }[];
  preview: { command: Command; basePort: number; healthPath: string; startTimeoutSeconds: number };
  workflow: { specApproval: boolean; reviewers: string[]; maxBuildRounds: number; maxConcurrentJobs: number; commandTimeoutMinutes: number };
  video: { enabled: boolean; command: Command; recordEveryJob: boolean; viewport: { width: number; height: number } };
  tools: { 'spec-writer': string[]; builder: string[]; reviewer: string[]; video: string[] };
};

export const FACTORY_DIR = 'factory';
export const STATE_DIR = '.factory';
export const CONFIG_FILE = path.join(FACTORY_DIR, 'factory.json');
export const PI_ENV_FILE = path.join(FACTORY_DIR, '.env');

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isStrArr = (v: unknown, nonEmpty = true): v is string[] =>
  Array.isArray(v) && (!nonEmpty || v.length > 0) && v.every((s) => typeof s === 'string');
const isInt = (v: unknown, min: number) => Number.isInteger(v) && (v as number) >= min;

/** Validate a parsed factory.json, failing on the first missing or malformed field. */
export function validateConfig(raw: any, file = CONFIG_FILE): Config {
  const problems: string[] = [];
  const need = (ok: boolean, field: string, what: string) => {
    if (!ok) problems.push(`${field} must be ${what}`);
  };
  need(isStr(raw?.app?.name), 'app.name', 'a string');
  need(isStr(raw?.mainBranch), 'mainBranch', 'a branch name');
  need(isStr(raw?.worktreeDir), 'worktreeDir', 'a path');
  need(isStr(raw?.issuesDir), 'issuesDir', 'a path');
  need(isInt(raw?.dashboard?.port, 1), 'dashboard.port', 'a port number');
  need(isStrArr(raw?.pi?.command), 'pi.command', 'a command array');
  need(isStrArr(raw?.pi?.args, false), 'pi.args', 'an array of strings');
  need(isInt(raw?.pi?.timeoutMinutes, 1), 'pi.timeoutMinutes', 'a whole number of minutes');
  need(isStrArr(raw?.neon?.command), 'neon.command', 'a command array');
  need(isStr(raw?.neon?.projectIdEnv), 'neon.projectIdEnv', 'the .env key holding the Neon project id');
  need(isStr(raw?.neon?.parentBranch), 'neon.parentBranch', 'a Neon branch name');
  need(isInt(raw?.neon?.expiresInDays, 1) && raw.neon.expiresInDays <= 30, 'neon.expiresInDays', 'between 1 and 30');
  need(isStrArr(raw?.neon?.connectionStringArgs, false), 'neon.connectionStringArgs', 'an array of strings');
  need(raw?.workspace?.env && typeof raw.workspace.env === 'object' && Object.values(raw.workspace.env).every(isStr), 'workspace.env', 'an object of strings');
  need(Array.isArray(raw?.workspace?.setup) && raw.workspace.setup.every((c: unknown) => isStrArr(c)), 'workspace.setup', 'a list of commands');
  need(isStr(raw?.migrations?.dir), 'migrations.dir', 'a path');
  need(isStrArr(raw?.migrations?.command), 'migrations.command', 'a command array');
  need(Array.isArray(raw?.checks) && raw.checks.every((c: any) => isStr(c?.name) && isStrArr(c?.command)), 'checks', 'a list of { name, command }');
  need(isStrArr(raw?.preview?.command), 'preview.command', 'a command array');
  need(isInt(raw?.preview?.basePort, 1), 'preview.basePort', 'a port number');
  need(isStr(raw?.preview?.healthPath) && raw.preview.healthPath.startsWith('/'), 'preview.healthPath', 'a path starting with /');
  need(isInt(raw?.preview?.startTimeoutSeconds, 1), 'preview.startTimeoutSeconds', 'a whole number of seconds');
  need(typeof raw?.workflow?.specApproval === 'boolean', 'workflow.specApproval', 'true or false');
  need(isStrArr(raw?.workflow?.reviewers), 'workflow.reviewers', 'a list of reviewer names');
  need(isInt(raw?.workflow?.maxBuildRounds, 1), 'workflow.maxBuildRounds', 'at least 1');
  need(isInt(raw?.workflow?.maxConcurrentJobs, 1), 'workflow.maxConcurrentJobs', 'at least 1');
  need(isInt(raw?.workflow?.commandTimeoutMinutes, 1), 'workflow.commandTimeoutMinutes', 'a whole number of minutes');
  need(typeof raw?.video?.enabled === 'boolean', 'video.enabled', 'true or false');
  need(isStrArr(raw?.video?.command), 'video.command', 'a command array, e.g. ["agent-browser"]');
  need(typeof raw?.video?.recordEveryJob === 'boolean', 'video.recordEveryJob', 'true or false');
  need(isInt(raw?.video?.viewport?.width, 320) && isInt(raw?.video?.viewport?.height, 240), 'video.viewport', '{ width, height } in pixels, at least 320 × 240');
  for (const role of ['spec-writer', 'builder', 'reviewer', 'video']) need(isStrArr(raw?.tools?.[role]), `tools.${role}`, 'a list of Pi tool names');
  if (raw?.video?.recordEveryJob === true && raw?.video?.enabled === false) {
    problems.push('video.recordEveryJob needs video.enabled: set videos up first (the factory\'s docs/videos.md)');
  }
  if (raw?.workspace?.env && !Object.values(raw.workspace.env).some((v) => v === '{{databaseUrl}}')) {
    problems.push('workspace.env must pass {{databaseUrl}} to the app (the task database)');
  }
  if (problems.length) fail(`${file} is invalid:\n  - ${problems.join('\n  - ')}`);
  return raw as Config;
}

export function loadConfig(root: string): Config {
  const file = path.join(root, CONFIG_FILE);
  if (!fs.existsSync(file)) fail(`No ${CONFIG_FILE} in ${root}. Run \`software-factory init\` there first.`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  const config = validateConfig(raw, file);
  for (const reviewer of config.workflow.reviewers) {
    const role = path.join(root, FACTORY_DIR, 'roles', `reviewer-${reviewer}.md`);
    if (!fs.existsSync(role)) fail(`workflow.reviewers lists "${reviewer}", but ${path.relative(root, role)} does not exist`);
  }
  return config;
}

/** The target repo's .env, parsed but never loaded into this process. */
export function readRootEnv(root: string): Record<string, string | undefined> {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) fail(`Missing ${file}. Copy .env.example and fill it in.`);
  return parseEnv(fs.readFileSync(file, 'utf8'));
}

/**
 * factory/.env: extra environment for Pi only, such as provider keys, on top of the environment
 * `serve` starts with. Every Pi session and the model list get it; the app's own commands never do.
 * It must exist (it may be empty) and be ignored by Git, and it may not set a key workspace.env sets.
 */
export function readPiEnv(root: string, config: Config): Record<string, string> {
  const file = path.join(root, PI_ENV_FILE);
  if (!fs.existsSync(file)) fail(`Missing ${file}. Create it (it may stay empty) and put any keys Pi needs there, e.g. OPENAI_API_KEY=...`);
  const ignored = spawnSync('git', ['check-ignore', '--quiet', PI_ENV_FILE], { cwd: root });
  if (ignored.status !== 0) fail(`${PI_ENV_FILE} is not ignored by Git in ${root}. Add .env to .gitignore: it holds Pi's provider keys.`);
  const env = parseEnv(fs.readFileSync(file, 'utf8')) as Record<string, string>;
  const clash = Object.keys(env).filter((key) => key in config.workspace.env);
  if (clash.length) fail(`${PI_ENV_FILE} sets ${clash.join(', ')}, which workspace.env sets for each job. Remove ${clash.length > 1 ? 'them' : 'it'} from ${PI_ENV_FILE}.`);
  return env;
}

/**
 * The environment for every command the factory runs: this process's environment without the
 * keys the factory writes per task. `node --env-file` lets existing variables win, so an inherited
 * DATABASE_URL would otherwise point a task at the wrong database.
 */
export function baseEnv(config: Config): Record<string, string | undefined> {
  const env = { ...process.env };
  for (const key of Object.keys(config.workspace.env)) delete env[key];
  return env;
}
