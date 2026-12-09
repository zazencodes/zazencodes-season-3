// Neon CLI calls: one database branch per job.
// Checked against `neon <cmd> --help` (CLI 9.9.6) and https://neon.com/docs/reference/neon-cli:
//   branches list --output json
//   branches create --name --parent --expires-at --no-secrets --output json
//   connection-string <branch> --ssl verify-full
//   branches delete <id|name>
// Every call passes --project-id. Output that can hold credentials is never logged.
import type { Config } from './config.ts';
import { fail, run } from './proc.ts';
import type { Env } from './proc.ts';

export type Branch = { id: string; name: string };

export class Neon {
  private config: Config['neon'];
  private projectId: string;
  private cwd: string;
  private env: Env;
  private timeoutMs: number;

  constructor(config: Config['neon'], projectId: string, cwd: string, env: Env, timeoutMs: number) {
    if (!projectId) fail(`${config.projectIdEnv} is missing from .env: the factory needs the Neon project to branch`);
    this.config = config;
    this.projectId = projectId;
    this.cwd = cwd;
    this.env = env;
    this.timeoutMs = timeoutMs;
  }

  private async neon(args: string[], signal?: AbortSignal): Promise<string> {
    const shown = [...this.config.command, ...args, '--project-id', `$${this.config.projectIdEnv}`].join(' ');
    return run([...this.config.command, ...args, '--project-id', this.projectId], {
      cwd: this.cwd,
      env: this.env,
      signal,
      timeoutMs: this.timeoutMs,
      label: shown,
    });
  }

  private parse(out: string, what: string): any {
    try {
      return JSON.parse(out);
    } catch {
      fail(`${what} did not return JSON`);
    }
  }

  async listBranches(): Promise<Branch[]> {
    const branches = this.parse(await this.neon(['branches', 'list', '--output', 'json']), 'neon branches list');
    if (!Array.isArray(branches)) fail('neon branches list did not return a list');
    return branches.map((b: any) => ({ id: b.id, name: b.name }));
  }

  /** A branch with a read-write compute. Neon deletes it at expiresAt unless the job ends first. */
  async createBranch(name: string, expiresAt: string, signal?: AbortSignal): Promise<Branch> {
    const args = ['branches', 'create', '--name', name, '--parent', this.config.parentBranch, '--expires-at', expiresAt, '--no-secrets', '--output', 'json'];
    const { branch } = this.parse(await this.neon(args, signal), 'neon branches create');
    if (!branch?.id) fail(`neon branches create returned no branch for ${name}`);
    return { id: branch.id, name: branch.name };
  }

  /** The direct connection string: the same URL serves migrations, checks, the builder and the preview. */
  async connectionString(branch: string, signal?: AbortSignal): Promise<string> {
    const url = (await this.neon(['connection-string', branch, ...this.config.connectionStringArgs], signal)).trim();
    if (!/^postgres(ql)?:\/\//.test(url)) fail(`neon connection-string ${branch} did not return a connection string`);
    return url;
  }

  /** Delete by branch id, so only the branch the job created can go, never a same-named one. */
  async deleteBranch(id: string): Promise<void> {
    await this.neon(['branches', 'delete', id]);
  }
}
