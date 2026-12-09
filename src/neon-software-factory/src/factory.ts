// The factory: turns requests into reviewed, previewed candidates and merges or discards them.
//
//   request → spec (Pi) → [spec approval] → worktree + Neon branch → build (Pi) → migrate + checks
//           → three reviewers in parallel (Pi) → rework while rounds remain → preview → operator decides
//
// Jobs run concurrently up to workflow.maxConcurrentJobs. Approvals and every change to the main
// checkout (merges and model changes) go through one lock, so they happen one at a time.
// Each Pi session runs with its worker's model from factory/models.json, read when the session starts.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { baseEnv, loadConfig, readPiEnv, readRootEnv } from './config.ts';
import type { Config } from './config.ts';
import { VideoNotEnabled, browserEnv, browserSteps, trimArgs } from './video.ts';
import { Git } from './git.ts';
import { ACTIVE_STAGES, VIDEO_ACTIVE, FINISHED_STAGES, JobStore, titleOf } from './jobs.ts';
import type { Video, Job, Round, SessionMeta, Stage } from './jobs.ts';
import { MODELS_FILE, listPiModels, loadModels, modelsJson, resolveModel, validateModels } from './models.ts';
import type { Models, PiModel } from './models.ts';
import { Neon } from './neon.ts';
import { runPi } from './pi.ts';
import { healthy, listeners, portInUse, startPreview, stopPreview } from './preview.ts';
import { Cancelled, FactoryError, exec, fail, tail } from './proc.ts';
import type { Env } from './proc.ts';
import { parseSpec, parseVerdict, rolePrompt } from './prompts.ts';
import { LineRedactor, makeRedactor, sensitiveValues, urlSecrets } from './redact.ts';
import type { Redactor } from './redact.ts';

const MAX_DIFF = 120_000;

export type Request = { text: string; source?: string | null };

/** Where a pipeline starts: a new job, an approved spec, an update from main, or a retry. */
type From = 'spec' | 'setup' | 'update' | 'review' | 'preview';

/** A FIFO mutex: run() calls execute one at a time in arrival order. */
class Lock {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => {});
    return next;
  }
}

/** Counting semaphore for work slots. */
class Slots {
  private free: number;
  private waiting: (() => void)[] = [];
  constructor(n: number) {
    this.free = n;
  }
  async acquire(signal: AbortSignal): Promise<void> {
    if (this.free > 0) {
      this.free--;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        this.waiting = this.waiting.filter((w) => w !== grant);
        reject(new Cancelled());
      };
      this.waiting.push(grant);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.free++;
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Factory {
  readonly root: string;
  readonly config: Config;
  models: Models;
  readonly store: JobStore;
  private rootEnv: Record<string, string | undefined>;
  private piEnv: Record<string, string>; // factory/.env, for Pi only
  private env: Env;
  private git: Git;
  private neon: Neon;
  private baseSecrets: string[];
  private jobSecrets = new Map<string, string[]>();
  private dbUrls = new Map<string, string>();
  private slots: Slots;
  private repoLock = new Lock();
  private controllers = new Map<string, AbortController>();
  private running = new Map<string, Promise<void>>();
  // Video takes run beside the pipeline: a ready job keeps its stage while a take records it.
  private videoControllers = new Map<string, AbortController>();
  private videoRuns = new Map<string, Promise<void>>();

  constructor(root: string) {
    this.root = root;
    this.config = loadConfig(root);
    this.models = loadModels(root, this.config);
    this.rootEnv = readRootEnv(root);
    this.piEnv = readPiEnv(root, this.config);
    this.env = baseEnv(this.config);
    this.git = new Git(root, this.env);
    this.store = new JobStore(root);
    this.slots = new Slots(this.config.workflow.maxConcurrentJobs);
    this.baseSecrets = [
      ...sensitiveValues(this.rootEnv).flatMap(urlSecrets),
      ...sensitiveValues(process.env as Env),
      ...Object.values(this.piEnv), // everything in factory/.env is treated as a secret
    ];
    this.neon = new Neon(this.config.neon, this.rootEnv[this.config.neon.projectIdEnv] ?? '', root, this.env, this.config.workflow.commandTimeoutMinutes * 60_000);
  }

  redactorFor(jobId: string | null): Redactor {
    return makeRedactor([...this.baseSecrets, ...(jobId ? (this.jobSecrets.get(jobId) ?? []) : [])]);
  }

  private save(job: Job) {
    this.store.save(job);
  }

  private log(job: Job, text: string, level: 'info' | 'error' = 'info') {
    this.store.log(job, this.redactorFor(job.id)(text), level);
  }

  private setStage(job: Job, stage: Stage, note?: string) {
    job.stage = stage;
    if (note) this.log(job, note);
    else this.save(job);
  }

  private markFailed(job: Job, error: unknown) {
    const message = this.redactorFor(job.id)(errorText(error));
    job.error = message;
    job.failedIn = job.stage === 'failed' ? job.failedIn : job.stage;
    job.stage = 'failed';
    this.log(job, `Failed: ${message}`, 'error');
  }

  // ---------------------------------------------------------------- lifecycle

  /** After a restart: jobs that were mid-pipeline failed; ready jobs get their previews back. */
  async recover(): Promise<void> {
    if (await this.git.test(['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) {
      fail(`The main checkout ${this.root} has an unfinished merge, probably from an approval interrupted by a stop. Inspect it, then run \`git merge --abort\` (or commit it), and start again.`);
    }
    for (const job of this.store.all()) {
      this.loadJobSecrets(job);
      if (job.stage === 'queued' || ACTIVE_STAGES.includes(job.stage)) {
        await this.stopJobPreview(job);
        this.markFailed(job, new FactoryError(`The factory stopped while this job was in ${job.stage}. Discard it and submit the request again.`));
      }
      const take = job.videos.at(-1);
      if (take && VIDEO_ACTIVE.includes(take.status)) this.failVideo(job, take, new FactoryError(`The factory stopped while video take ${take.n} was ${take.status}. Record it again.`));
    }
    await Promise.all(
      this.store.all().filter((j) => j.stage === 'ready').map(async (job) => {
        try {
          await this.restartPreview(job);
        } catch (error) {
          this.markFailed(job, error);
        }
      }),
    );
  }

  /** Stop everything this process started: Pi sessions, commands and previews. */
  async shutdown(): Promise<void> {
    for (const controller of [...this.controllers.values(), ...this.videoControllers.values()]) controller.abort();
    await Promise.allSettled([...this.running.values(), ...this.videoRuns.values()]);
    await Promise.all(this.store.all().map((j) => this.stopJobPreview(j)));
  }

  /** Stop a job's preview if it is still the process the factory started, and forget it. */
  private async stopJobPreview(job: Job): Promise<void> {
    if (!job.preview) return;
    await stopPreview(job.preview);
    job.preview = null;
    this.save(job);
  }

  private loadJobSecrets(job: Job) {
    const file = path.join(job.worktree, '.env');
    if (!fs.existsSync(file)) return;
    const env = parseEnv(fs.readFileSync(file, 'utf8'));
    const keys = Object.entries(this.config.workspace.env).filter(([, v]) => v.includes('{{databaseUrl}}')).map(([k]) => k);
    this.jobSecrets.set(job.id, keys.flatMap((k) => (env[k] ? urlSecrets(env[k]!) : [])));
  }

  // ---------------------------------------------------------------- operator actions

  submit(requests: Request[]): Job[] {
    if (!requests.length) fail('Submit at least one request');
    for (const r of requests) if (!r.text?.trim()) fail('Every request needs some text');
    const titles = requests.map((r) => titleOf(r.text)); // validate every request before claiming any job
    const jobs = requests.map((r, i) => {
      const title = titles[i];
      const { id, number } = this.store.claim(title);
      const port = this.config.preview.basePort + number;
      const job: Job = {
        id, number, title, request: r.text.trim(), source: r.source ?? null,
        stage: 'queued', createdAt: new Date().toISOString(), updatedAt: '',
        spec: null, gitBranch: `factory/${id}`,
        worktree: path.resolve(this.root, this.config.worktreeDir, id),
        neonBranch: `factory/${id}`, neonBranchId: null, expiresAt: null,
        port, previewUrl: `http://localhost:${port}`, preview: null, migration: null,
        created: { worktree: false, gitBranch: false, neonBranch: false },
        rounds: [], sessions: [], videos: [], activity: [], error: null, failedIn: null, mergeCommit: null,
      };
      this.log(job, `Submitted${job.source ? ` from ${job.source}` : ''}`);
      return job;
    });
    for (const job of jobs) this.launch(job, 'spec');
    return jobs;
  }

  /** Every model Pi can run, for the dashboard's picker. */
  async piModels(): Promise<PiModel[]> {
    const redact = this.redactorFor(null);
    return (await listPiModels(this.config.pi, this.root, { ...this.env, ...this.piEnv })).map((m) => ({ ...m, provider: redact(m.provider), id: redact(m.id), name: redact(m.name) }));
  }

  /**
   * Replace the worker models: write factory/models.json and commit it to main, under the repo lock so
   * it never lands in the middle of a merge. Sessions that start afterwards use the new models.
   */
  setModels(raw: unknown): Promise<Models> {
    const models = validateModels(raw, this.config);
    return this.repoLock.run(async () => {
      if (modelsJson(models) === modelsJson(this.models)) return this.models;
      const branch = await this.git.currentBranch();
      if (branch !== this.config.mainBranch) fail(`The main checkout is on ${branch || 'a detached HEAD'}, not ${this.config.mainBranch}. Switch it back, then save the models again.`);
      fs.writeFileSync(path.join(this.root, MODELS_FILE), modelsJson(models));
      this.models = models;
      try {
        await this.git.run(['add', '--', MODELS_FILE]);
        await this.git.run(['commit', '--no-verify', '-q', '-m', 'Set the factory models', '--', MODELS_FILE]);
      } catch (error) {
        fail(`Saved ${MODELS_FILE}, but committing it failed, so approvals will refuse the dirty checkout until you commit it:\n${errorText(error)}`);
      }
      return models;
    });
  }

  approveSpec(id: string): void {
    const job = this.store.get(id);
    if (job.stage !== 'spec-approval') fail(`${id} is in ${job.stage}, not waiting for spec approval`);
    this.log(job, 'Spec approved');
    this.launch(job, 'setup');
  }

  /** Merge main into the job's branch, let the builder resolve conflicts, and re-check. */
  update(id: string): void {
    const job = this.store.get(id);
    if (job.stage !== 'ready') fail(`${id} is in ${job.stage}. Only a job waiting for a decision can be updated from ${this.config.mainBranch}.`);
    this.refuseWhileRecording(job, `updating it from ${this.config.mainBranch}`);
    this.launch(job, 'update');
  }

  /** Resume a failed job from the stage it failed in. Spec, review and preview failures can resume. */
  retry(id: string): void {
    const job = this.store.get(id);
    if (job.stage !== 'failed') fail(`${id} is in ${job.stage}. Only a failed job can be retried.`);
    const from = job.failedIn;
    if (from !== 'spec' && from !== 'review' && from !== 'preview') fail(`${id} failed in ${from}, which cannot be retried. Discard it and submit the request again.`);
    this.log(job, `Retrying from ${from}`);
    this.launch(job, from);
  }

  approve(id: string): Promise<void> {
    const job = this.store.get(id);
    if (job.stage !== 'ready') fail(`${id} is in ${job.stage}. Only a job waiting for a decision can be approved.`);
    this.refuseWhileRecording(job, 'approving it');
    job.error = null;
    this.setStage(job, 'approving', `Approved by the operator; waiting for the merge lock`);
    const work = this.repoLock.run(() => this.merge(job));
    this.running.set(id, work);
    return work.finally(() => this.running.delete(id));
  }

  /** Checks run before the returned promise, so a refused discard throws straight away. */
  discard(id: string): Promise<void> {
    const job = this.store.get(id);
    if (FINISHED_STAGES.includes(job.stage)) fail(`${id} is already ${job.stage}`);
    if (job.stage === 'approving') fail(`${id} is being merged. Wait for the merge to finish.`);
    if (job.stage === 'discarding') fail(`${id} is already being discarded`);
    return this.discardJob(job);
  }

  private async discardJob(job: Job): Promise<void> {
    const id = job.id;
    const controller = this.controllers.get(id);
    if (controller) {
      this.log(job, 'Discarding: stopping the running work');
      controller.abort();
      await this.running.get(id)?.catch(() => {});
    }
    const video = this.videoControllers.get(id);
    if (video) {
      this.log(job, 'Discarding: stopping the video recording');
      video.abort();
      await this.videoRuns.get(id);
    }
    this.setStage(job, 'discarding', 'Discarding: removing the preview, worktree, Git branch and Neon branch');
    try {
      await this.removeResources(job);
      job.error = null;
      this.setStage(job, 'discarded', 'Discarded');
    } catch (error) {
      this.markFailed(job, error);
      throw error;
    }
  }

  /**
   * Discard every unfinished job, then remove leftover worktrees in worktreeDir and factory/* Git branches
   * in this repo. Neon branches are removed only through the jobs that created them: the Neon project
   * may hold other repos' factory branches. The runner must be stopped.
   */
  async clean(report: (line: string) => void): Promise<void> {
    for (const job of this.store.all()) {
      if (FINISHED_STAGES.includes(job.stage)) continue;
      report(`discard ${job.id}`);
      await this.removeResources(job);
    }
    const worktreeDir = path.resolve(this.root, this.config.worktreeDir);
    const realDir = fs.existsSync(worktreeDir) ? fs.realpathSync(worktreeDir) : worktreeDir;
    const listed = (await this.worktrees()).filter((w) => [worktreeDir, realDir].includes(path.dirname(w)));
    for (const wt of listed) {
      report(`git worktree remove --force ${wt}`);
      await this.git.run(['worktree', 'remove', '--force', wt]);
    }
    await this.git.run(['worktree', 'prune']);
    const branches = (await this.git.out(['for-each-ref', '--format=%(refname:short)', 'refs/heads/factory/'])).split('\n').filter(Boolean);
    for (const b of branches) {
      report(`git branch -D ${b}`);
      await this.git.run(['branch', '-D', b]);
    }
    if (fs.existsSync(worktreeDir) && fs.readdirSync(worktreeDir).length === 0) fs.rmdirSync(worktreeDir);
    this.store.removeAll();
    report('job records removed');
  }

  // ---------------------------------------------------------------- pipeline

  private launch(job: Job, from: From) {
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    const work = this.pipeline(job, from, controller.signal).finally(() => {
      this.controllers.delete(job.id);
      this.running.delete(job.id);
    });
    this.running.set(job.id, work);
  }

  private async pipeline(job: Job, from: From, signal: AbortSignal): Promise<void> {
    job.error = null;
    job.failedIn = null;
    this.setStage(job, 'queued');
    let holding = false;
    try {
      await this.slots.acquire(signal);
      holding = true;
      if (from === 'spec') {
        await this.specStage(job, signal);
        if (this.config.workflow.specApproval) {
          this.setStage(job, 'spec-approval', 'Spec ready: waiting for the operator to approve it');
          return;
        }
      }
      if (from === 'spec' || from === 'setup') {
        await this.setupStage(job, signal);
        await this.buildLoop(job, 'initial', '', signal);
      } else if (from === 'update') await this.updateStage(job, signal);
      else if (from === 'review') await this.resumeReviews(job, signal);
      await this.previewStage(job, signal);
      if (this.config.video.recordEveryJob) this.launchVideo(job);
    } catch (error) {
      if (error instanceof Cancelled || signal.aborted) return;
      if (!(error instanceof FactoryError)) console.error(error);
      this.markFailed(job, error);
    } finally {
      if (holding) this.slots.release();
    }
  }

  private vars(job: Job, extra: Record<string, string | number> = {}): Record<string, string | number> {
    const c = this.config;
    return {
      appName: c.app.name,
      jobId: job.id,
      title: job.title,
      request: job.request,
      spec: job.spec ?? '',
      mainBranch: c.mainBranch,
      branch: job.gitBranch,
      worktree: job.worktree,
      port: job.port,
      previewUrl: job.previewUrl,
      migrationsDir: c.migrations.dir,
      migrationFile: `${c.migrations.dir}/${job.id}.sql`,
      migrateCommand: c.migrations.command.join(' '),
      checkCommands: c.checks.map((k) => k.command.join(' ')).join('\n') || '(none)',
      ...extra,
    };
  }

  private workspaceEnv(job: Job): Record<string, string> {
    const url = this.workspaceDatabaseUrl(job);
    const values: Record<string, string> = { databaseUrl: url, port: String(job.port), jobId: job.id };
    const out: Record<string, string> = {};
    for (const [key, template] of Object.entries(this.config.workspace.env)) {
      out[key] = template.replace(/\{\{(databaseUrl|port|jobId)\}\}/g, (_, k: string) => values[k]);
      if (/\{\{/.test(out[key])) fail(`workspace.env.${key} uses an unknown placeholder (allowed: {{databaseUrl}}, {{port}}, {{jobId}})`);
    }
    return out;
  }

  private workspaceDatabaseUrl(job: Job): string {
    const url = this.dbUrls.get(job.id);
    if (url) return url;
    const file = path.join(job.worktree, '.env');
    if (!fs.existsSync(file)) fail(`${job.id} has no workspace .env; its database connection is unknown`);
    const key = Object.entries(this.config.workspace.env).find(([, v]) => v === '{{databaseUrl}}')![0];
    return parseEnv(fs.readFileSync(file, 'utf8'))[key] ?? fail(`${file} has no ${key}`);
  }

  private jobEnv(job: Job): Env {
    return { ...this.env, ...this.workspaceEnv(job) };
  }

  /** Run a command for a job, logging its redacted output to logs/<step>.log. */
  private async command(job: Job, step: string, argv: string[], cwd: string, env: Env, signal: AbortSignal): Promise<{ ok: boolean; output: string }> {
    const redact = this.redactorFor(job.id);
    const file = this.store.logFile(job.id, step);
    fs.appendFileSync(file, `$ ${argv.join(' ')}\n`);
    const lines = new LineRedactor(redact, (text) => fs.appendFileSync(file, text));
    const result = await exec(argv, {
      cwd, env, signal, onOutput: (c) => lines.push(c), timeoutMs: this.config.workflow.commandTimeoutMinutes * 60_000,
    }).finally(() => lines.end());
    const output = redact(`${result.stdout}\n${result.stderr}`).trim();
    fs.appendFileSync(file, `\n[exit ${result.code ?? result.signal}]\n\n`);
    return { ok: result.code === 0, output };
  }

  private async session(job: Job, o: {
    key: string; role: string; round: number; roleFile: string; vars: Record<string, string | number>;
    cwd: string; env: Env; tools: string[]; piSession: string; signal: AbortSignal;
  }): Promise<string> {
    const prompt = rolePrompt(this.root, o.roleFile, o.vars);
    const { model, thinking } = resolveModel(this.models, o.role);
    const meta: SessionMeta = {
      key: o.key, role: o.role, round: o.round, status: 'running', model, thinking,
      startedAt: new Date().toISOString(), endedAt: null, usage: { input: 0, output: 0, cost: 0 }, error: null,
    };
    job.sessions = job.sessions.filter((s) => s.key !== o.key);
    job.sessions.push(meta);
    fs.rmSync(path.join(this.store.jobDir(job.id), 'sessions', `${o.key}.jsonl`), { force: true });
    this.log(job, `${o.role} started (${o.key}) · ${model} · ${thinking}`);
    const redact = this.redactorFor(job.id);
    try {
      const result = await runPi({
        pi: this.config.pi, model, thinking, name: `${job.id} ${o.key}`, cwd: o.cwd, env: { ...o.env, ...this.piEnv }, tools: o.tools, prompt,
        sessionFile: path.join(this.store.jobDir(job.id), 'pi', o.piSession),
        stderrLog: this.store.logFile(job.id, `pi-${o.key}`), redact, signal: o.signal,
        onItem: (item) => this.store.appendTranscript(job.id, o.key, item),
        onDelta: (kind, text) => this.store.emitDelta(job.id, o.key, kind, text),
      });
      meta.status = 'done';
      meta.usage = result.usage;
      meta.endedAt = new Date().toISOString();
      this.store.appendTranscript(job.id, o.key, { type: 'result', at: meta.endedAt, status: 'done', text: 'Session finished', usage: result.usage });
      this.log(job, `${o.role} finished (${o.key})`);
      return result.text;
    } catch (error) {
      meta.status = 'failed';
      meta.error = error instanceof Cancelled ? 'Cancelled' : redact(errorText(error));
      meta.endedAt = new Date().toISOString();
      this.store.appendTranscript(job.id, o.key, { type: 'result', at: meta.endedAt, status: 'failed', text: meta.error, usage: meta.usage });
      this.save(job);
      throw error;
    }
  }

  private async specStage(job: Job, signal: AbortSignal) {
    this.setStage(job, 'spec', 'Writing the spec');
    const reply = await this.session(job, {
      key: 'spec', role: 'spec-writer', round: 0, roleFile: 'spec-writer', vars: this.vars(job),
      cwd: this.root, env: this.env, tools: this.config.tools['spec-writer'], piSession: 'spec.jsonl', signal,
    });
    job.spec = parseSpec(reply);
    this.save(job);
  }

  private async setupStage(job: Job, signal: AbortSignal) {
    this.setStage(job, 'setup', 'Creating the worktree and the Neon branch');
    if (fs.existsSync(job.worktree)) fail(`${job.worktree} already exists`);
    await this.repoLock.run(async () => {
      if (await this.git.branchExists(job.gitBranch)) fail(`Git branch ${job.gitBranch} already exists`);
      fs.mkdirSync(path.dirname(job.worktree), { recursive: true });
      await this.git.run(['worktree', 'add', '-b', job.gitBranch, job.worktree, this.config.mainBranch], signal);
      job.created.worktree = true;
      job.created.gitBranch = true;
      this.save(job);
    });
    this.log(job, `Worktree ${job.worktree} on ${job.gitBranch}`);

    if ((await this.neon.listBranches()).some((b) => b.name === job.neonBranch)) fail(`Neon branch ${job.neonBranch} already exists`);
    const expiresAt = new Date(Date.now() + this.config.neon.expiresInDays * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
    const branch = await this.neon.createBranch(job.neonBranch, expiresAt, signal);
    job.neonBranchId = branch.id;
    job.created.neonBranch = true;
    job.expiresAt = expiresAt;
    this.log(job, `Neon branch ${job.neonBranch} (${branch.id}) from ${this.config.neon.parentBranch}, expires ${expiresAt}`);
    const url = await this.neon.connectionString(job.neonBranch, signal);
    this.dbUrls.set(job.id, url);
    this.jobSecrets.set(job.id, urlSecrets(url));

    const env = this.workspaceEnv(job);
    for (const value of Object.values(env)) if (/["\n\\]/.test(value)) fail('A workspace.env value contains a quote, backslash or newline');
    fs.writeFileSync(path.join(job.worktree, '.env'), Object.entries(env).map(([k, v]) => `${k}="${v}"`).join('\n') + '\n', { mode: 0o600 });
    await this.git.at(job.worktree).ensureIgnored('.env');
    this.log(job, `Wrote ${Object.keys(env).join(', ')} to the worktree .env (credentials hidden)`);

    for (const argv of this.config.workspace.setup) {
      this.log(job, `$ ${argv.join(' ')}`);
      const { ok, output } = await this.command(job, 'setup', argv, job.worktree, this.jobEnv(job), signal);
      if (!ok) fail(`${argv.join(' ')} failed in the worktree:\n${tail(output)}`);
    }
  }

  /**
   * Build, migrate, check and review until the reviewers pass or the rounds run out. `resume` skips the
   * build and checks of a round that already passed them, and reviews it again.
   */
  private async buildLoop(job: Job, firstReason: Round['reason'], firstFeedback: string, signal: AbortSignal, resume?: { round: Round; attempt: number }) {
    let reason = firstReason;
    let feedback = firstFeedback;
    for (let attempt = resume?.attempt ?? 1; ; attempt++) {
      const round = resume && attempt === resume.attempt ? resume.round : await this.buildRound(job, reason, feedback, signal);
      const n = round.n;

      if (round.checks.status !== 'passed') {
        if (attempt < this.config.workflow.maxBuildRounds) {
          reason = 'checks';
          feedback = `The checks failed after your last change. Fix the cause, then stop.\n\n${tail(round.checks.output ?? '', 80)}`;
          continue;
        }
        fail(`Checks still fail after ${attempt} build round(s). See round ${n} in the job.`);
      }

      const changes = await this.reviewStage(job, round, signal);
      if (!changes.length) {
        this.log(job, `Round ${n}: every reviewer passed`);
        return;
      }
      if (attempt < this.config.workflow.maxBuildRounds) {
        reason = 'review';
        feedback = changes.map(([name, report]) => `## ${name} reviewer\n\n${report}`).join('\n\n');
        continue;
      }
      this.log(job, `Round ${n}: ${changes.map(([n]) => n).join(', ')} still request changes and the build rounds are used up. The operator decides.`, 'error');
      return;
    }
  }

  /** One build round: the builder's session, its commit, then migrations and checks. */
  private async buildRound(job: Job, reason: Round['reason'], feedback: string, signal: AbortSignal): Promise<Round> {
    const wt = this.git.at(job.worktree);
    const n = job.rounds.length + 1;
    const round: Round = {
      n, reason,
      build: { session: `builder-r${n}`, commit: null, summary: null, files: [] },
      checks: { status: 'pending', output: null },
      reviews: Object.fromEntries(this.config.workflow.reviewers.map((r) => [r, { verdict: 'pending', session: null, report: null }])),
    };
    job.rounds.push(round);
    this.setStage(job, 'build', `Round ${n}: building${reason === 'initial' ? '' : ` (${reason === 'review' ? 'addressing review findings' : reason === 'checks' ? 'fixing failed checks' : 'resolving conflicts with ' + this.config.mainBranch})`}`);

    const first = reason === 'initial';
    const startHead = await wt.head();
    round.build.summary = await this.session(job, {
      key: round.build.session, role: 'builder', round: n,
      roleFile: first ? 'builder' : 'builder-rework', vars: this.vars(job, { round: n, feedback }),
      cwd: job.worktree, env: this.jobEnv(job), tools: this.config.tools.builder, piSession: 'builder.jsonl', signal,
    });
    await this.stopStrayListeners(job);
    await this.commitRound(job, round, wt, first, startHead);
    await this.checkStage(job, round, signal);
    return round;
  }

  /** Review the last round again, then carry on the build loop it belongs to. */
  private async resumeReviews(job: Job, signal: AbortSignal) {
    const round = job.rounds.at(-1) ?? fail(`${job.id} has no round to review`);
    if (round.checks.status !== 'passed') fail(`Round ${round.n} of ${job.id} did not pass its checks, so it cannot be reviewed`);
    const loopStart = job.rounds.findLastIndex((r) => r.reason === 'initial' || r.reason === 'update');
    await this.buildLoop(job, round.reason, '', signal, { round, attempt: job.rounds.length - loopStart });
  }

  /** Commit the builder's work. It is told not to commit, but if it did, its commits count too. */
  private async commitRound(job: Job, round: Round, wt: Git, first: boolean, startHead: string) {
    const dirty = await wt.dirty();
    const merging = await wt.test(['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
    if (dirty.length || merging) {
      const markers = await exec(['git', 'grep', '-n', '-E', '^(<<<<<<<|>>>>>>>) ', '--', '.'], { cwd: job.worktree, env: this.env });
      if (markers.code === 0) fail(`The builder left merge conflicts unresolved:\n${tail(markers.stdout, 10)}`);
      await wt.run(['add', '-A']);
      await wt.run(['commit', '--no-verify', '-m', `${job.title} (${job.id}, round ${round.n})`]);
    }
    const head = await wt.head();
    if (head !== startHead) round.build.commit = head;
    else if (first) fail('The builder finished without changing any files');
    else this.log(job, `Round ${round.n}: the builder made no further changes`);
    const main = this.config.mainBranch;
    if (round.reason === 'update' && !(await wt.test(['merge-base', '--is-ancestor', main, 'HEAD']))) {
      fail(`The merge with ${main} was lost: ${main} is not part of ${job.gitBranch}. Choose "Update from ${main}" again.`);
    }
    await this.checkNoCredentials(job, wt);
    round.build.files = (await wt.changes(this.config.mainBranch)).map((c) => `${c.status} ${c.file}`);
    job.migration = await this.checkMigrations(job, wt);
    this.save(job);
  }

  /** The job's credentials must never be committed: reviewers only see them masked, so they would pass unnoticed. */
  private async checkNoCredentials(job: Job, wt: Git) {
    const tracked = await wt.out(['ls-files', '--', '.env']);
    if (tracked) fail(`.env is committed on ${job.gitBranch}. It holds the job's database credentials; discard the job.`);
    const diff = await wt.run(['diff', `${this.config.mainBranch}...HEAD`]);
    const exact = makeRedactor([...this.baseSecrets, ...(this.jobSecrets.get(job.id) ?? [])], { patterns: false });
    if (exact(diff) !== diff) fail(`The change on ${job.gitBranch} contains a credential (a connection string, password or API key from the environment). Discard the job.`);
  }

  /** Anything the builder left listening on the job's port would answer for the preview. Stop it. */
  private async stopStrayListeners(job: Job) {
    if (!(await portInUse(job.port))) return;
    const pids = listeners(job.port);
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch (error: any) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
    this.log(job, `The builder left a process listening on port ${job.port} (pid ${pids.join(', ') || 'unknown'}); stopped it`, 'error');
    for (const started = Date.now(); await portInUse(job.port); await new Promise((r) => setTimeout(r, 200))) {
      if (Date.now() - started > 10_000) fail(`Port ${job.port} is still in use after stopping what the builder left there`);
    }
  }

  /** The migration contract: at most one new migration, named after the job; existing ones untouched. */
  private async checkMigrations(job: Job, wt: Git): Promise<string | null> {
    const expected = `${this.config.migrations.dir}/${job.id}.sql`;
    const changes = await wt.changes(this.config.mainBranch, [this.config.migrations.dir]);
    const bad = changes.filter((c) => !(c.status === 'A' && c.file === expected));
    if (bad.length) {
      fail(`Migrations must stay versioned: add only ${expected} and leave existing migrations alone. Found: ${bad.map((c) => `${c.status} ${c.file}`).join(', ')}`);
    }
    return changes.length ? expected : null;
  }

  private async checkStage(job: Job, round: Round, signal: AbortSignal): Promise<boolean> {
    this.setStage(job, 'checks', `Round ${round.n}: applying migrations to the task database and running checks`);
    round.checks.status = 'running';
    this.save(job);
    const outputs: string[] = [];
    for (const { name, command } of [{ name: 'migrate', command: this.config.migrations.command }, ...this.config.checks]) {
      const { ok, output } = await this.command(job, `checks-r${round.n}`, command, job.worktree, this.jobEnv(job), signal);
      outputs.push(`$ ${command.join(' ')}\n${tail(output, 40)}`);
      if (!ok) {
        round.checks = { status: 'failed', output: outputs.join('\n\n') };
        this.log(job, `Round ${round.n}: ${name} failed`, 'error');
        return false;
      }
    }
    round.checks = { status: 'passed', output: outputs.join('\n\n') };
    this.log(job, `Round ${round.n}: migrations and checks passed`);
    return true;
  }

  /** Run every reviewer in parallel. Returns [reviewer, report] for those requesting changes. */
  private async reviewStage(job: Job, round: Round, signal: AbortSignal): Promise<[string, string][]> {
    this.setStage(job, 'review', `Round ${round.n}: ${this.config.workflow.reviewers.length} reviewers working in parallel`);
    let diff = this.redactorFor(job.id)(await this.git.at(job.worktree).diff(this.config.mainBranch));
    if (diff.length > MAX_DIFF) diff = `${diff.slice(0, MAX_DIFF)}\n\n… diff truncated at ${MAX_DIFF} characters; read the remaining files directly.`;
    const vars = this.vars(job, { round: round.n, diff, buildSummary: round.build.summary ?? '', checks: round.checks.output ?? '' });
    const results = await Promise.allSettled(
      this.config.workflow.reviewers.map(async (name) => {
        const key = `reviewer-${name}-r${round.n}`;
        round.reviews[name] = { verdict: 'running', session: key, report: null };
        this.save(job);
        try {
          const report = await this.session(job, {
            key, role: `reviewer-${name}`, round: round.n, roleFile: `reviewer-${name}`, vars: { ...vars, reviewer: name },
            cwd: job.worktree, env: this.jobEnv(job), tools: this.config.tools.reviewer, piSession: `${key}.jsonl`, signal,
          });
          const verdict = parseVerdict(report);
          round.reviews[name] = { verdict, session: key, report };
          this.log(job, `Round ${round.n}: ${name} review ${verdict}`);
          return report;
        } catch (error) {
          round.reviews[name] = { verdict: 'failed', session: key, report: errorText(error) };
          this.save(job);
          throw error;
        }
      }),
    );
    if (signal.aborted) throw new Cancelled();
    const failed = this.config.workflow.reviewers.filter((_, i) => results[i].status === 'rejected');
    if (failed.length) fail(`Review failed for ${failed.join(', ')}: ${failed.map((f) => round.reviews[f].report).join('; ')}`);
    return this.config.workflow.reviewers.filter((r) => round.reviews[r].verdict === 'CHANGES').map((r) => [r, round.reviews[r].report ?? '']);
  }

  private async previewStage(job: Job, signal: AbortSignal) {
    this.setStage(job, 'preview', `Starting the preview on port ${job.port}`);
    await this.restartPreview(job, signal);
    this.setStage(job, 'ready', `Preview ready at ${job.previewUrl}. Waiting for the operator to approve or discard.`);
  }

  private async restartPreview(job: Job, signal?: AbortSignal) {
    await this.stopJobPreview(job);
    job.preview = await startPreview({
      preview: this.config.preview, cwd: job.worktree, env: this.jobEnv(job), port: job.port,
      logFile: this.store.logFile(job.id, 'preview'), redact: this.redactorFor(job.id), signal,
    });
    this.save(job);
  }

  async previewUp(job: Job): Promise<boolean> {
    return job.stage === 'ready' && (await healthy(`${job.previewUrl}${this.config.preview.healthPath}`));
  }

  private async updateStage(job: Job, signal: AbortSignal) {
    const main = this.config.mainBranch;
    this.setStage(job, 'build', `Merging ${main} into ${job.gitBranch}`);
    await this.stopJobPreview(job);
    const wt = this.git.at(job.worktree);
    const merge = await exec(['git', 'merge', '--no-edit', main], { cwd: job.worktree, env: this.env, signal });
    if (merge.code === 0) {
      this.log(job, `${main} merged cleanly`);
      const round: Round = {
        n: job.rounds.length + 1, reason: 'update',
        build: { session: '', commit: await wt.head(), summary: `Merged ${main} without conflicts.`, files: [] },
        checks: { status: 'pending', output: null },
        reviews: Object.fromEntries(this.config.workflow.reviewers.map((r) => [r, { verdict: 'pending', session: null, report: null }])),
      };
      round.build.files = (await wt.changes(main)).map((c) => `${c.status} ${c.file}`);
      job.rounds.push(round);
      job.migration = await this.checkMigrations(job, wt);
      if (!(await this.checkStage(job, round, signal))) fail(`Checks fail after merging ${main}. Discard the job or resubmit it.`);
      // The feature itself did not change, so the previous round's verdicts still stand.
      round.reviews = structuredClone(job.rounds[job.rounds.length - 2].reviews);
      this.save(job);
      return;
    }
    const conflicted = await wt.conflicts();
    if (!conflicted.length) fail(`git merge ${main} failed:\n${tail(merge.stderr + merge.stdout)}`);
    this.log(job, `Conflicts with ${main} in ${conflicted.join(', ')}: the builder resolves them`);
    const feedback = `${main} moved on since you built this feature, and merging it into your branch conflicts in:\n${conflicted.map((f) => `- ${f}`).join('\n')}\n\nThe merge is in progress in your worktree. Resolve every conflict so both ${main}'s changes and this feature work, remove all conflict markers, and stage nothing (the factory commits). If ${main} added migrations, apply them with \`${this.config.migrations.command.join(' ')}\`.`;
    await this.buildLoop(job, 'update', feedback, signal);
  }

  // ---------------------------------------------------------------- videos

  /**
   * Start a new video take of a ready job; the take reports through the job. While video.enabled is off
   * it throws VideoNotEnabled before touching the job, and the dashboard offers the setup prompt.
   */
  recordVideo(id: string): void {
    if (!this.config.video.enabled) throw new VideoNotEnabled();
    const job = this.store.get(id);
    if (job.stage !== 'ready') fail(`${job.id} is in ${job.stage}. Only a job with a running preview can be recorded.`);
    this.refuseWhileRecording(job, 'recording another take');
    this.launchVideo(job);
  }

  private refuseWhileRecording(job: Job, what: string) {
    const take = job.videos.at(-1);
    if (take && VIDEO_ACTIVE.includes(take.status)) fail(`Video take ${take.n} of ${job.id} is ${take.status}. Wait for it to finish before ${what}.`);
  }

  private launchVideo(job: Job) {
    const n = job.videos.length + 1;
    const take: Video = {
      n, file: `videos/${String(n).padStart(3, '0')}.mp4`, session: `video-${n}`, status: 'opening', commit: null,
      startedAt: new Date().toISOString(), endedAt: null, summary: null, error: null,
    };
    job.videos.push(take);
    this.log(job, `Video take ${n}: opening the preview in agent-browser`);
    const controller = new AbortController();
    this.videoControllers.set(job.id, controller);
    const work = this.videoTake(job, take, controller.signal)
      .catch((error) => this.failVideo(job, take, error))
      .finally(() => {
        this.videoControllers.delete(job.id);
        this.videoRuns.delete(job.id);
      });
    this.videoRuns.set(job.id, work);
  }

  /** One take: the factory opens and records the browser, Pi shows the feature, ffmpeg trims the result. */
  private async videoTake(job: Job, take: Video, signal: AbortSignal): Promise<void> {
    const out = path.join(this.store.jobDir(job.id), take.file);
    const raw = out.replace(/\.mp4$/, '.raw.webm');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const env = browserEnv(this.env, job.id);
    const step = `video-${take.n}`;
    const browser = async (args: string[], cancel: AbortSignal) => {
      const r = await this.command(job, step, [...this.config.video.command, ...args], job.worktree, env, cancel);
      if (!r.ok) fail(`${this.config.video.command.join(' ')} ${args.join(' ')} failed:\n${tail(r.output, 15)}`);
    };
    const wt = this.git.at(job.worktree);

    take.commit = await wt.head();
    if (!(await healthy(`${job.previewUrl}${this.config.preview.healthPath}`))) fail(`The preview at ${job.previewUrl} is not answering`);
    let opened = false;
    let recording = false;
    try {
      opened = true;
      await browser(browserSteps.open(job.previewUrl), signal);
      await browser(browserSteps.viewport(this.config.video.viewport), signal);
      await browser(browserSteps.recordStart(raw), signal);
      recording = true;
      take.status = 'recording';
      this.log(job, `Video take ${take.n}: recording while Pi shows the feature`);
      take.summary = await this.session(job, {
        key: take.session, role: 'video', round: take.n, roleFile: 'video',
        vars: this.vars(job, { browserCommand: this.config.video.command.join(' ') }),
        cwd: job.worktree, env, tools: this.config.tools.video, piSession: `${take.session}.jsonl`, signal,
      });
      await browser(browserSteps.recordStop, signal);
      recording = false;
    } finally {
      // Stop the recording and close the job's browser after a failure or a cancel too, so neither outlives the take.
      const cleanup = new AbortController().signal;
      const steps: [boolean, string[]][] = [[recording, browserSteps.recordStop], [opened, browserSteps.close]];
      for (const [needed, args] of steps) {
        if (!needed) continue;
        try {
          await browser(args, cleanup);
        } catch (error) {
          this.log(job, `Video take ${take.n}: ${errorText(error)}`, 'error');
        }
      }
    }

    const changed = await wt.dirty();
    if ((await wt.head()) !== take.commit || changed.length) {
      fail(`The video session changed the worktree${changed.length ? ` (${changed.slice(0, 5).map((l) => l.slice(3)).join(', ')})` : ''}. Those changes were never reviewed: discard the job, or undo them in ${job.worktree}.`);
    }
    if (!fs.existsSync(raw)) fail(`agent-browser saved no recording at ${raw}`);
    take.status = 'trimming';
    this.log(job, `Video take ${take.n}: shortening the idle stretches with ffmpeg`);
    const trim = await this.command(job, step, trimArgs(raw, out), job.worktree, this.env, signal);
    if (!trim.ok) fail(`ffmpeg could not trim the recording:\n${tail(trim.output, 15)}`);
    fs.rmSync(raw);
    take.status = 'done';
    take.endedAt = new Date().toISOString();
    this.log(job, `Video take ${take.n} is ready${take.n > 1 ? `; it supersedes take ${take.n - 1}` : ''}`);
  }

  /** A failed take keeps its record and transcript but no partial video. */
  private failVideo(job: Job, take: Video, error: unknown) {
    const out = path.join(this.store.jobDir(job.id), take.file);
    for (const file of [out, out.replace(/\.mp4$/, '.raw.webm')]) fs.rmSync(file, { force: true });
    if (!(error instanceof FactoryError) && !(error instanceof Cancelled)) console.error(error);
    take.status = 'failed';
    take.error = error instanceof Cancelled ? 'Cancelled' : this.redactorFor(job.id)(errorText(error));
    take.endedAt = new Date().toISOString();
    this.log(job, `Video take ${take.n} failed: ${take.error}`, 'error');
  }

  // ---------------------------------------------------------------- approval

  private async merge(job: Job): Promise<void> {
    const main = this.config.mainBranch;
    let migrated = false;
    try {
      this.log(job, `Merging ${job.gitBranch} into ${main}`);
      const branch = await this.git.currentBranch();
      if (branch !== main) fail(`The main checkout is on ${branch || 'a detached HEAD'}, not ${main}. Switch it back, then approve again.`);
      const dirty = await this.git.dirty();
      if (dirty.length) fail(`The main checkout has uncommitted changes (${dirty.slice(0, 5).map((l) => l.slice(3)).join(', ')}). Commit or stash them, then approve again.`);
      const wtDirty = await this.git.at(job.worktree).dirty();
      if (wtDirty.length) fail(`The worktree has uncommitted changes (${wtDirty.slice(0, 5).map((l) => l.slice(3)).join(', ')}). They were never reviewed.`);
      await this.checkNoCredentials(job, this.git.at(job.worktree));

      // From here on, any failure undoes the merge (see catch) so the main checkout is never left mid-merge.
      const merge = await exec(['git', 'merge', '--no-ff', '--no-commit', job.gitBranch], { cwd: this.root, env: this.env });
      if (merge.code !== 0) {
        const conflicted = await this.git.conflicts();
        if (conflicted.length) fail(`Conflicts with ${main} in ${conflicted.join(', ')}. Choose "Update from ${main}" to have the builder resolve them, or discard.`);
        fail(`git merge failed:\n${tail(merge.stderr + merge.stdout)}`);
      }
      this.log(job, `Applying migrations to the main database: ${this.config.migrations.command.join(' ')}`);
      const migrate = await this.command(job, 'approve', this.config.migrations.command, this.root, this.env, new AbortController().signal);
      if (!migrate.ok) fail(`Migrating the main database failed, so the merge was undone:\n${tail(migrate.output)}`);
      migrated = true;
      await this.git.run(['commit', '--no-verify', '-m', `Merge ${job.gitBranch}: ${job.title}`]);
      job.mergeCommit = await this.git.head();
      this.log(job, `Merged into ${main} as ${job.mergeCommit.slice(0, 8)}${job.migration ? `, ${job.migration} applied to the main database` : ''}`);
    } catch (error) {
      let message = errorText(error);
      if (await this.git.test(['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) {
        const abort = await exec(['git', 'merge', '--abort'], { cwd: this.root, env: this.env });
        if (abort.code !== 0) message += `\ngit merge --abort also failed, so the main checkout is mid-merge: ${tail(abort.stderr)}`;
      }
      if (migrated) message += `\nThe main database already has the migrations applied, but the code was not merged. Fix the cause, then approve again (applied migrations are skipped).`;
      job.error = this.redactorFor(job.id)(message);
      this.log(job, `Approval failed: ${job.error}`, 'error');
      job.stage = 'ready';
      this.save(job);
      throw error;
    }
    try {
      await this.removeResources(job, true);
      this.setStage(job, 'merged', 'Cleaned up the preview, worktree, Git branch and Neon branch');
    } catch (error) {
      job.error = `Merged, but cleanup failed: ${this.redactorFor(job.id)(errorText(error))}`;
      job.stage = 'merged';
      this.log(job, job.error, 'error');
    }
  }

  private async worktrees(): Promise<string[]> {
    return (await this.git.out(['worktree', 'list', '--porcelain'])).split('\n')
      .filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  }

  private async isWorktree(dir: string): Promise<boolean> {
    const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
    return (await this.worktrees()).some((w) => real(w) === real(dir));
  }

  /**
   * Stop the preview and delete the worktree, Git branch and Neon branch, but only those this job created:
   * a name that already existed belongs to someone else. Approval calls it while holding the repo lock.
   */
  private async removeResources(job: Job, holdingRepoLock = false): Promise<void> {
    await this.stopJobPreview(job);
    const removeGit = async () => {
      if (job.created.worktree) {
        if (await this.isWorktree(job.worktree)) await this.git.run(['worktree', 'remove', '--force', job.worktree]);
        else if (fs.existsSync(job.worktree)) fs.rmSync(job.worktree, { recursive: true, force: true });
        await this.git.run(['worktree', 'prune']);
      }
      if (job.created.gitBranch && (await this.git.branchExists(job.gitBranch))) await this.git.run(['branch', '-D', job.gitBranch]);
    };
    if (holdingRepoLock) await removeGit();
    else await this.repoLock.run(removeGit);
    const id = job.neonBranchId;
    if (job.created.neonBranch && id && (await this.neon.listBranches()).some((b) => b.id === id)) await this.neon.deleteBranch(id);
    this.dbUrls.delete(job.id);
  }
}
