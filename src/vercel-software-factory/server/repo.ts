import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function git(cwd: string, args: string[], input = '', index?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const options = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
    const child = execFile('git', [...options, ...args], {
      // Local operations only. Never forward server credentials or Git overrides.
      env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '',
        // Don't let status refresh the user's index during approval checks.
        GIT_OPTIONAL_LOCKS: '0', GIT_INDEX_FILE: index },
      cwd, encoding: 'buffer', maxBuffer: 128 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.toString().trim() || error.message))
      else resolve(stdout)
    })
    child.stdin!.on('error', (error: NodeJS.ErrnoException) => {
      // Git may reject a patch before consuming all of stdin.
      if (error.code !== 'EPIPE') reject(error)
    }).end(input)
  })
}

// Use the same policy in both directions. This filters names, not file contents.
function excluded(path: string) {
  return path.split('/').some(part =>
    /^(?:\.git|\.fx|\.fx\.json|\.env.*|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws|\.gnupg|\.vercel|\.docker)$/is.test(part) ||
    /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|(?:secrets?|credentials|service[-_]?account)(?:\..*)?|.*\.(?:pem|key|p12|pfx|jks))$/is.test(part))
}

async function cleanHead(repo: string) {
  if ((await git(repo, ['rev-parse', '--show-prefix'])).toString() !== '\n') {
    throw new Error('Choose the root of a Git working tree')
  }
  const base = (await git(repo, ['rev-parse', '--verify', 'HEAD'])).toString().trim()
  const status = await git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=normal'])
  if (status.length) throw new Error('A clean Git working tree is required, including untracked files')
  return base
}

export async function snapshot(repo: string): Promise<{ repo: string, base: string, archive: Buffer }> {
  repo = await realpath(repo)
  const base = await cleanHead(repo)
  const files = await git(repo, ['ls-tree', '-rz', base])
  const omit: string[] = []
  for (const entry of new TextDecoder('utf-8', { fatal: true }).decode(files).split('\0')) {
    if (!entry) continue
    const path = entry.slice(entry.indexOf('\t') + 1)
    if (excluded(path)) omit.push(`:(exclude,literal)${path}`)
    else if (!entry.startsWith('100')) throw new Error(`Symlinks and submodules are not supported: ${path}`)
  }
  // Archiving the tree rather than the commit omits even the commit ID from tar metadata.
  const archive = await git(repo, ['archive', '--format=tar', `${base}^{tree}`, '--', '.', ...omit])
  return { repo, base, archive }
}

async function validatePatch(repo: string, base: string, patch: string, writeTree: boolean) {
  if (await cleanHead(repo) !== base) throw new Error('Git HEAD changed since the snapshot')
  if (!patch) {
    if (writeTree) throw new Error('Cannot create a branch for an empty patch')
    return ''
  }
  // Runner emits --no-renames diffs. Keep one path per entry and only regular files.
  if (/^(?:(?:rename|copy) (?:from|to) |(?:new file|deleted file|new|old) mode (?!100(?:644|755)$))/m.test(patch)) {
    throw new Error('Patch contains an unsupported rename, copy or file mode')
  }
  const stats = await git(repo, ['apply', '--numstat', '-z'], patch)
  for (const entry of stats.toString().split('\0')) {
    const path = entry.split('\t').slice(2).join('\t')
    if (excluded(path)) throw new Error(`Patch touches a protected path: ${path}`)
  }
  const dir = await mkdtemp(join(tmpdir(), 'factory-index-'))
  const index = join(dir, 'index')
  try {
    // A restored file may have stale stat data. Refresh only the disposable index.
    await git(repo, ['read-tree', base], '', index)
    await git(repo, ['update-index', '--refresh'], '', index)
    // --index also checks ignored/untracked targets against the committed preimage.
    await git(repo, ['apply', '--check', '--index', '--whitespace=nowarn'], patch, index)
    if (!writeTree) return ''
    await git(repo, ['apply', '--cached', '--whitespace=nowarn'], patch, index)
    return (await git(repo, ['write-tree'], '', index)).toString().trim()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function checkPatch(repo: string, base: string, patch: string): Promise<void> {
  await validatePatch(repo, base, patch, false)
}

export async function applyPatch(repo: string, base: string, patch: string): Promise<void> {
  await checkPatch(repo, base, patch)
  // Deliberately omit --index here: acceptance leaves an unstaged working-tree diff.
  if (patch) await git(repo, ['apply', '--whitespace=nowarn'], patch)
}

export async function createBranch(repo: string, base: string, patch: string, branch: string): Promise<void> {
  const ref = `refs/heads/${branch}`
  await git(repo, ['check-ref-format', ref])
  const tree = await validatePatch(repo, base, patch, true)

  const name = 'Factory'
  const email = 'factory@localhost'
  const commit = await git(repo, [
    '-c', `author.name=${name}`, '-c', `author.email=${email}`,
    '-c', `committer.name=${name}`, '-c', `committer.email=${email}`,
    'commit-tree', tree, '-p', base, '--no-gpg-sign',
  ], `Apply approved changes for ${branch}\n`)
  // An empty expected old value makes creation atomic, even for concurrent approvals.
  await git(repo, ['update-ref', '--no-deref', ref, commit.toString().trim(), ''])
}
