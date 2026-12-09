// Git calls. Every command runs with the factory's base environment and fails loudly.
import { exec, fail, run } from './proc.ts';
import type { Env } from './proc.ts';

export class Git {
  readonly cwd: string;
  private env: Env;

  constructor(cwd: string, env: Env) {
    this.cwd = cwd;
    this.env = env;
  }

  at(cwd: string): Git {
    return new Git(cwd, this.env);
  }

  run(args: string[], signal?: AbortSignal): Promise<string> {
    return run(['git', ...args], { cwd: this.cwd, env: this.env, signal, label: `git ${args.join(' ')}` });
  }

  async out(args: string[]): Promise<string> {
    return (await this.run(args)).trim();
  }

  /** Exit code instead of an exception, for commands whose failure is an answer. */
  async test(args: string[]): Promise<boolean> {
    return (await exec(['git', ...args], { cwd: this.cwd, env: this.env })).code === 0;
  }

  branchExists(branch: string): Promise<boolean> {
    return this.test(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  }

  currentBranch(): Promise<string> {
    return this.out(['branch', '--show-current']);
  }

  /** Uncommitted changes as porcelain lines. */
  async dirty(): Promise<string[]> {
    return (await this.out(['status', '--porcelain', '--untracked-files=all'])).split('\n').filter(Boolean);
  }

  head(): Promise<string> {
    return this.out(['rev-parse', 'HEAD']);
  }

  /** Files that differ between the merge base with `base` and HEAD: "A\tpath" lines. */
  async changes(base: string, pathspec: string[] = []): Promise<{ status: string; file: string }[]> {
    const out = await this.out(['diff', '--name-status', '--no-renames', `${base}...HEAD`, '--', ...pathspec]);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [status, file] = line.split('\t');
        return { status, file };
      });
  }

  diff(base: string): Promise<string> {
    return this.run(['diff', '--stat', '--patch', `${base}...HEAD`]);
  }

  async conflicts(): Promise<string[]> {
    return (await this.out(['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
  }

  async ensureIgnored(file: string): Promise<void> {
    if (!(await this.test(['check-ignore', '--quiet', file]))) {
      fail(`${file} is not ignored by Git in ${this.cwd}. Add it to .gitignore: it holds the task's database credentials.`);
    }
  }
}
