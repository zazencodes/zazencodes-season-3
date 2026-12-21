import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { applyPatch, checkPatch, createBranch, snapshot } from './repo.ts'

function fixture(t: TestContext) {
  const repo = mkdtempSync(join(tmpdir(), 'factory-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
  const write = (path: string, contents: string) => writeFileSync(join(repo, path), contents)
  const read = (path: string) => readFileSync(join(repo, path), 'utf8')
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  write('source file', 'before\n')
  write('.gitignore', 'ignored\n')
  write('ignored', 'private\n')
  git('add', '.')
  git('commit', '-qm', 'history marker')
  return { repo, git, write, read }
}

test('local Git receives no server credentials or inherited repository overrides', async t => {
  const { repo, read } = fixture(t)
  const bin = join(repo, '.git', 'probe')
  mkdirSync(bin)
  writeFileSync(join(bin, 'git'), `#!/bin/sh
set -eu
if env | grep -qE '^(GIT_DIR|GIT_WORK_TREE|AI_GATEWAY_API_KEY)='; then exit 1; fi
[ "$2" = core.hooksPath=/dev/null ] && [ "$4" = core.fsmonitor=false ] || exit 1
PATH=\${PATH#*:} exec git "$@"
`, { mode: 0o755 })
  const previous = process.env
  t.after(() => { process.env = previous })
  process.env = { ...previous, PATH: `${bin}:${previous.PATH}`, GIT_DIR: '/missing',
    GIT_WORK_TREE: '/missing', AI_GATEWAY_API_KEY: 'canary' }
  const { base } = await snapshot(repo)
  await applyPatch(repo, base, addition('new.txt'))
  assert.equal(read('new.txt'), 'added\n')
})

function addition(path: string) {
  return `diff --git a/${path} b/${path}
new file mode 100644
--- /dev/null
+++ b/${path}
@@ -0,0 +1 @@
+added
`
}

test('snapshot is a root-relative tar without history or protected files', async t => {
  const { repo, git, write } = fixture(t)
  mkdirSync(join(repo, '.fx'))
  mkdirSync(join(repo, 'src'))
  for (const name of ['.fx/auth.json', '.fx.json', '.env', '.npmrc', 'src/.env.local', 'src/server.key']) {
    write(name, 'protected marker')
  }
  write('src/index.ts', 'export {}\n')
  git('add', '-f', '.fx', '.fx.json', '.env', '.npmrc', 'src')
  git('commit', '-qm', 'add files')
  const { base, archive } = await snapshot(repo)
  assert.equal(base, git('rev-parse', 'HEAD').trim())
  const files = execFileSync('tar', ['tf', '-'], { input: archive, encoding: 'utf8' }).trim().split('\n')
  assert.deepEqual(files.filter(f => !f.endsWith('/')).sort(), ['.gitignore', 'source file', 'src/index.ts'])
  for (const marker of ['history marker', 'protected marker', 'private', base]) assert(!archive.includes(marker))
})

test('checking and discarding are read-only; acceptance leaves unstaged changes and no commits', async t => {
  const { repo, git, read, write } = fixture(t)
  const { base } = await snapshot(repo)
  write('source file', 'after\n')
  const patch = git('diff', '--binary', '--no-renames', 'HEAD') + addition('new.txt')
  write('source file', 'before\n')
  // Force stale stat data, even if both writes occur within one filesystem tick.
  utimesSync(join(repo, 'source file'), 1, 1)
  const index = join(repo, '.git', 'index')
  const before = readFileSync(index)
  await checkPatch(repo, base, patch)
  assert.deepEqual(readFileSync(index), before)
  assert.equal(read('source file'), 'before\n')
  await applyPatch(repo, base, patch)
  assert.deepEqual(readFileSync(index), before)
  assert.equal(read('source file'), 'after\n')
  assert.equal(read('new.txt'), 'added\n')
  assert.equal(git('diff', '--cached'), '')
  assert.equal(git('rev-parse', 'HEAD').trim(), base)
})

test('branch approval commits exactly the reviewed tree without changing HEAD, index or files', async t => {
  const { repo, git, write, read } = fixture(t)
  const { base } = await snapshot(repo)
  const branch = 'factory/job-003'
  const head = git('symbolic-ref', 'HEAD')
  write('source file', 'after  \n')
  write('new.bin', '\0binary\n')
  git('add', '.')
  const tree = git('write-tree')
  const patch = git('diff', '--cached', '--binary', '--no-renames', base)
  rmSync(join(repo, 'new.bin'))
  write('source file', 'before\n')
  git('add', '.')
  const index = () => readFileSync(join(repo, '.git', 'index'))
  const before = index()
  // Stale stat metadata makes an accidental status refresh observable.
  utimesSync(join(repo, 'source file'), 1, 1)
  await createBranch(repo, base, patch, branch)
  assert.deepEqual(index(), before)
  assert.equal(git('symbolic-ref', 'HEAD'), head)
  assert.equal(git('rev-parse', 'HEAD').trim(), base)
  assert.equal(git('status', '--porcelain'), '')
  assert.equal(read('source file'), 'before\n')
  assert.equal(git('rev-parse', `${branch}^{tree}`), tree)
  assert.equal(git('log', '-1', '--format=%P', branch).trim(), base)
  const bot = 'Factory <factory@localhost>'
  assert.equal(git('log', '-1', '--format=%an <%ae>%n%cn <%ce>', branch), `${bot}\n${bot}\n`)
  assert.equal(git('log', '-1', '--format=%B', branch).trim(), `Apply approved changes for ${branch}`)
  const tip = git('rev-parse', branch)
  await assert.rejects(createBranch(repo, base, addition('other'), branch), /already exists/)
  assert.equal(git('rev-parse', branch), tip)
})

test('branch approval rejects empty, protected, dirty and stale changes before publishing a ref', async t => {
  const { repo, git, write } = fixture(t)
  const { base } = await snapshot(repo)
  const refs = () => git('for-each-ref', '--format=%(refname)', 'refs/heads')
  const before = refs()
  const approve = (patch: string) => createBranch(repo, base, patch, 'factory/job-003')
  await assert.rejects(approve(''), /empty/)
  await assert.rejects(approve(addition('.env')), /protected/)
  write('local', 'work')
  await assert.rejects(approve(addition('new')), /clean/)
  git('add', 'local')
  git('commit', '-qm', 'advance')
  await assert.rejects(approve(addition('new')), /HEAD changed/)
  assert.equal(refs(), before)
})

test('rejects untracked, unstaged, staged and stale checkouts without overwriting work', async t => {
  const { repo, git, write, read } = fixture(t)
  const { base } = await snapshot(repo)
  const patch = addition('new.txt')
  await checkPatch(repo, base, patch)
  write('new.txt', 'local')
  await assert.rejects(applyPatch(repo, base, patch), /clean/)
  assert.equal(read('new.txt'), 'local')
  git('add', 'new.txt')
  await assert.rejects(snapshot(repo), /clean/)
  git('commit', '-qm', 'advance')
  await assert.rejects(applyPatch(repo, base, patch), /HEAD changed/)
  write('source file', 'local edit')
  await assert.rejects(snapshot(repo), /clean/)
})

test('rejects protected, ignored, unsafe and invalid patches as a unit', async t => {
  const { repo, read, git } = fixture(t)
  const { base } = await snapshot(repo)
  for (const path of ['.fx/config', '.fx.json', 'src/.env', '.git/config', '../outside', 'ignored']) {
    await assert.rejects(applyPatch(repo, base, addition('ok') + addition(path)))
  }
  const ignoredEdit = '--- a/ignored\n+++ b/ignored\n@@ -1 +1 @@\n-private\n+overwritten\n'
  await assert.rejects(applyPatch(repo, base, ignoredEdit))
  await assert.rejects(applyPatch(repo, base, addition('link').replace('100644', '120000')))
  await assert.rejects(applyPatch(repo, base, 'not a diff'))
  assert.equal(read('ignored'), 'private\n')
  assert.equal(git('status', '--porcelain'), '')
  symlinkSync('ignored', join(repo, 'link'))
  git('add', 'link')
  git('commit', '-qm', 'link')
  await assert.rejects(snapshot(repo), /Symlinks/)
})
