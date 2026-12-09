// software-factory init: install the factory's workflow, role prompts, settings and models into a target repo.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE, FACTORY_DIR, PI_ENV_FILE, STATE_DIR, validateConfig } from './config.ts';
import type { Config } from './config.ts';
import { MODELS_FILE, initialModels, modelsJson, validateModels } from './models.ts';
import { fail } from './proc.ts';

const TEMPLATE = path.resolve(import.meta.dirname, '../template/factory');
const SKILL = path.resolve(import.meta.dirname, '../template/skills/factory-mode/SKILL.md');
/** Factory mode, installed once per agent family: Claude Code reads .claude/skills, Codex and others .agents/skills. */
export const SKILL_PATHS = ['.claude/skills/factory-mode/SKILL.md', '.agents/skills/factory-mode/SKILL.md'];

/** The settings a new install starts with. Every value is written out, so nothing is implied. */
export function initialConfig(opts: { name: string; repoDir: string }): Config {
  return {
    app: { name: opts.name },
    mainBranch: 'main',
    worktreeDir: `../${path.basename(opts.repoDir)}-worktrees`,
    issuesDir: 'issues',
    dashboard: { port: 4300 },
    pi: {
      command: ['pi'],
      args: ['--no-extensions', '--no-skills', '--no-prompt-templates'],
      timeoutMinutes: 30,
    },
    neon: {
      command: ['npx', '--yes', 'neon@latest'],
      projectIdEnv: 'NEON_PROJECT_ID',
      parentBranch: 'main',
      expiresInDays: 7,
      connectionStringArgs: ['--ssl', 'verify-full'],
    },
    workspace: {
      env: {
        DATABASE_URL: '{{databaseUrl}}',
        PORT: '{{port}}',
        APP_LABEL: 'factory/{{jobId}}',
        PGSSLROOTCERT: 'system',
      },
      setup: [['npm', 'ci', '--no-audit', '--no-fund']],
    },
    migrations: { dir: 'migrations', command: ['npm', 'run', 'migrate'] },
    checks: [{ name: 'check', command: ['npm', 'run', 'check'] }],
    preview: { command: ['npm', 'start'], basePort: 3000, healthPath: '/health', startTimeoutSeconds: 60 },
    workflow: {
      specApproval: false,
      reviewers: ['code-quality', 'security', 'edge-cases'],
      maxBuildRounds: 2,
      maxConcurrentJobs: 4,
      commandTimeoutMinutes: 15,
    },
    video: {
      enabled: false,
      command: ['agent-browser'],
      recordEveryJob: false,
      viewport: { width: 1280, height: 800 },
    },
    tools: {
      'spec-writer': ['read', 'grep', 'find', 'ls'],
      builder: ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'],
      reviewer: ['read', 'grep', 'find', 'ls'],
      video: ['bash', 'read'],
    },
  };
}

const PI_ENV_TEMPLATE = `# Environment for the factory's Pi sessions only, on top of the environment \`serve\` starts with.
# Put the keys Pi needs for your models here, for example:
# OPENAI_API_KEY=sk-...
# Git ignores this file. The factory masks every value here in what it stores and shows.
`;

function copyDir(from: string, to: string, created: string[], root: string) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst, created, root);
    else {
      fs.copyFileSync(src, dst);
      created.push(path.relative(root, dst));
    }
  }
}

/** Add lines to .gitignore that are not there yet. */
function ignore(root: string, lines: string[]): string[] {
  const file = path.join(root, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(current.split('\n').map((l) => l.trim()));
  const add = lines.filter((l) => !have.has(l));
  if (add.length) fs.writeFileSync(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`);
  return add;
}

export function init(root: string, opts: { name: string }): string[] {
  if (fs.existsSync(path.join(root, FACTORY_DIR))) fail(`${path.join(root, FACTORY_DIR)} already exists. The factory is installed here.`);
  if (!fs.existsSync(path.join(root, '.git'))) fail(`${root} is not the root of a Git repository`);
  for (const skill of SKILL_PATHS) if (fs.existsSync(path.join(root, path.dirname(skill)))) fail(`${path.join(root, path.dirname(skill))} already exists.`);
  const created: string[] = [];
  copyDir(TEMPLATE, path.join(root, FACTORY_DIR), created, root);
  for (const skill of SKILL_PATHS) {
    fs.mkdirSync(path.join(root, path.dirname(skill)), { recursive: true });
    fs.copyFileSync(SKILL, path.join(root, skill));
    created.push(skill);
  }
  const config = validateConfig(initialConfig({ ...opts, repoDir: root }));
  fs.writeFileSync(path.join(root, CONFIG_FILE), JSON.stringify(config, null, 2) + '\n');
  created.push(CONFIG_FILE);
  fs.writeFileSync(path.join(root, MODELS_FILE), modelsJson(validateModels(initialModels(config), config)));
  created.push(MODELS_FILE);
  const ignored = ignore(root, [`${STATE_DIR}/`, '.env']);
  if (ignored.length) created.push(`.gitignore (+ ${ignored.join(', ')})`);
  // Written after .gitignore covers it: it is for keys and never committed.
  fs.writeFileSync(path.join(root, PI_ENV_FILE), PI_ENV_TEMPLATE);
  created.push(`${PI_ENV_FILE} (ignored by Git)`);
  return created.sort();
}
