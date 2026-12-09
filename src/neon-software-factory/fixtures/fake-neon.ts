#!/usr/bin/env node
// Test fixture: a stand-in for the Neon CLI subset the factory uses. Never used outside tests.
//
// Branches live in a JSON file (FAKE_NEON_STATE). Connection strings point at nothing.
//
//   branches list --output json --project-id <id>
//   branches create --name <n> --parent <p> --expires-at <t> --no-secrets --output json --project-id <id>
//   connection-string <branch> [--ssl <mode>] --project-id <id>
//   branches delete <id|name> --project-id <id>
import fs from 'node:fs';

type Branch = { id: string; name: string; parent: string; expiresAt: string | null; database: string };
type State = { branches: Branch[]; next: number };

const STATE = process.env.FAKE_NEON_STATE ?? die('FAKE_NEON_STATE is not set');

function die(message: string): never {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(1);
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function withLock<T>(fn: () => T): T {
  const lock = `${STATE}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      if (Date.now() - started > 30_000) die('state lock timeout');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmdirSync(lock);
  }
}

function load(): State {
  if (!fs.existsSync(STATE)) return { branches: [{ id: 'br-main-000000', name: 'main', parent: '', expiresAt: null, database: 'main' }], next: 1 };
  return JSON.parse(fs.readFileSync(STATE, 'utf8'));
}

const save = (s: State) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2));

const urlFor = (database: string) => `postgresql://fixture_owner:npg_fixturePassw0rd@fixture.local/${database}?sslmode=require`;

const args = process.argv.slice(2);
flag(args, '--project-id') ?? die('--project-id is required');

if (args[0] === 'branches' && args[1] === 'list') {
  if (flag(args, '--output') !== 'json') die('fixture supports --output json only');
  const s = load();
  console.log(JSON.stringify(s.branches.map((b) => ({ id: b.id, name: b.name, parent_id: b.parent, expires_at: b.expiresAt }))));
} else if (args[0] === 'branches' && args[1] === 'create') {
  const name = flag(args, '--name') ?? die('--name is required');
  const parent = flag(args, '--parent') ?? die('--parent is required');
  if (!args.includes('--no-secrets')) die('the factory must pass --no-secrets');
  const branch = withLock(() => {
    const s = load();
    if (s.branches.some((b) => b.name === name)) die(`branch ${name} already exists`);
    const from = s.branches.find((b) => b.name === parent) ?? die(`parent ${parent} not found`);
    const b: Branch = { id: `br-fixture-${String(s.next++).padStart(6, '0')}`, name, parent: from.id, expiresAt: flag(args, '--expires-at') ?? null, database: `branch_${name.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}` };
    s.branches.push(b);
    save(s);
    return b;
  });
  console.log(JSON.stringify({ branch: { id: branch.id, name: branch.name, parent_id: branch.parent }, endpoints: [{ id: `ep-${branch.id}` }] }));
} else if (args[0] === 'connection-string') {
  const name = args[1] ?? die('branch name required');
  const b = load().branches.find((x) => x.name === name) ?? die(`branch ${name} not found`);
  console.log(urlFor(b.database));
} else if (args[0] === 'branches' && args[1] === 'delete') {
  const name = args[2] ?? die('branch name required');
  const b = withLock(() => {
    const s = load();
    const found = s.branches.find((x) => x.id === name || x.name === name) ?? die(`branch ${name} not found`);
    if (found.name === 'main') die('refusing to delete main');
    s.branches = s.branches.filter((x) => x !== found);
    save(s);
    return found;
  });
  console.log(JSON.stringify({ id: b.id, name: b.name }));
} else {
  die(`fixture does not support: ${args.join(' ')}`);
}
