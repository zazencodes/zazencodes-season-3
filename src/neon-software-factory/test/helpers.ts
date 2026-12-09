// A throwaway target repo with a tiny app, the factory installed, and the fixture Pi and Neon wired in.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { init } from '../src/init.ts';

export const FIXTURES = path.resolve(import.meta.dirname, '../fixtures');
export const MAIN_URL = 'postgresql://main_owner:npg_mainSecretValue1@main.fixture.local/neondb?sslmode=verify-full';

const APP = {
  'package.json': JSON.stringify({ name: 'tiny-app', private: true, type: 'module', scripts: { start: 'node server.mjs', migrate: 'node migrate.mjs', check: 'node check.mjs' } }, null, 2),
  'server.mjs': `import http from 'node:http';
const port = Number(process.env.PORT);
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL missing');
http.createServer((req, res) => {
  res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'text/plain' });
  res.end(req.url === '/health' ? 'ok ' + process.env.APP_LABEL : 'no');
}).listen(port, () => console.log('tiny app on ' + port));
`,
  // Stands in for a database: applied migrations are recorded in .applied next to the checkout.
  'migrate.mjs': `import fs from 'node:fs';
const applied = fs.existsSync('.applied') ? fs.readFileSync('.applied', 'utf8').split('\\n').filter(Boolean) : [];
const pending = fs.readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort().filter((f) => !applied.includes(f));
for (const f of pending) { if (fs.readFileSync('migrations/' + f, 'utf8').includes('FAIL')) { console.error('migration ' + f + ' failed'); process.exit(1); } fs.appendFileSync('.applied', f + '\\n'); console.log('applying ' + f); }
console.log('applied ' + pending.length);
`,
  'check.mjs': `import fs from 'node:fs';
if (fs.existsSync('features/FAIL')) { console.error('check failed: features/FAIL exists'); process.exit(1); }
console.log('check ok, DATABASE_URL is ' + process.env.DATABASE_URL);
console.log('provider key in checks: ' + (process.env.FACTORY_TEST_KEY ? 'yes' : 'no'));
`,
  'migrations/000_init.sql': '-- baseline\n',
  'NOTES.md': '# Notes\n',
  'AGENTS.md': '# Tiny app\n\nnpm start, npm run migrate, npm run check.\n',
  '.gitignore': '.applied\n',
  'issues/001-first.md': '# First feature\n\nA first change.\n',
};

export type Fixture = { root: string; worktrees: string; neonState: string; browserState: string; cleanup: () => void };

export function makeRepo(opts: { basePort: number; dashboardPort: number; maxBuildRounds?: number }): Fixture {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'software-factory-test-')));
  const root = path.join(base, 'tiny-app');
  for (const [file, content] of Object.entries(APP)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Factory Test');
  git('config', 'user.email', 'factory-test@example.invalid');
  init(root, { name: 'Tiny App' });
  const configFile = path.join(root, 'factory/factory.json');
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  config.pi.command = ['node', path.join(FIXTURES, 'fake-pi.ts')];
  config.pi.args = [];
  config.neon.command = ['node', path.join(FIXTURES, 'fake-neon.ts')];
  config.video.enabled = true; // set up, with the fake agent-browser and fixtures/bin/ffmpeg
  config.video.command = ['node', path.join(FIXTURES, 'fake-agent-browser.ts')];
  config.workspace.setup = [];
  config.preview.basePort = opts.basePort;
  config.preview.startTimeoutSeconds = 15;
  config.dashboard.port = opts.dashboardPort;
  config.workflow.maxBuildRounds = opts.maxBuildRounds ?? 2;
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
  fs.writeFileSync(path.join(root, '.env'), `NEON_PROJECT_ID=fixture-project\nDATABASE_URL="${MAIN_URL}"\nPORT=${opts.basePort}\nAPP_LABEL=main\n`);
  git('add', '-A');
  git('commit', '-q', '-m', 'Tiny app with the factory installed');
  execFileSync('node', ['migrate.mjs'], { cwd: root, stdio: 'pipe' }); // the main database starts at the baseline
  const neonState = path.join(base, 'neon-state.json');
  process.env.FAKE_NEON_STATE = neonState;
  // Videos: the fake agent-browser keeps its sessions here, and fixtures/bin/ffmpeg shadows any real ffmpeg.
  const browserState = path.join(base, 'agent-browser');
  process.env.FAKE_AGENT_BROWSER_STATE = browserState;
  const bin = path.join(FIXTURES, 'bin');
  if (!process.env.PATH?.startsWith(`${bin}${path.delimiter}`)) process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  return { root, worktrees: path.join(base, 'tiny-app-worktrees'), neonState, browserState, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

export async function waitFor<T>(what: string, fn: () => T | undefined | false, timeoutMs = 60_000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Every file under a directory, for scanning stored output for leaked secrets. */
export function allFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
