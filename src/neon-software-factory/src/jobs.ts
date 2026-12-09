// Job records and role transcripts under .factory/jobs/<id>/ in the target repo.
//
//   job.json              the job: stage, branches, rounds, verdicts, activity
//   sessions/<key>.jsonl  one redacted transcript per Pi session (what the dashboard shows)
//   pi/<role>.jsonl       Pi's own session files, so the builder can continue its session
//   logs/<step>.log       redacted output of setup, migrations, checks and the preview
//   videos/<n>.mp4         recorded videos of the preview, one file per take
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './config.ts';
import type { PreviewProcess } from './preview.ts';
import { fail } from './proc.ts';

export type Stage =
  | 'queued'
  | 'spec'
  | 'spec-approval'
  | 'setup'
  | 'build'
  | 'checks'
  | 'review'
  | 'preview'
  | 'ready'
  | 'approving'
  | 'merged'
  | 'discarding'
  | 'discarded'
  | 'failed';

/** Stages where a pipeline is working on the job (it holds a work slot or the merge lock). */
export const ACTIVE_STAGES: Stage[] = ['spec', 'setup', 'build', 'checks', 'review', 'preview', 'approving', 'discarding'];
export const FINISHED_STAGES: Stage[] = ['merged', 'discarded'];

export type Verdict = 'pending' | 'running' | 'PASS' | 'CHANGES' | 'failed';

export type Usage = { input: number; output: number; cost: number };

export type SessionMeta = {
  key: string; // spec, builder-r1, reviewer-security-r1, ...
  role: string; // spec-writer, builder, reviewer-security
  round: number; // 0 for the spec
  status: 'running' | 'done' | 'failed';
  model: string;
  thinking: string;
  startedAt: string;
  endedAt: string | null;
  usage: Usage;
  error: string | null;
};

export type Round = {
  n: number;
  reason: 'initial' | 'review' | 'checks' | 'update';
  build: { session: string; commit: string | null; summary: string | null; files: string[] };
  checks: { status: 'pending' | 'running' | 'passed' | 'failed'; output: string | null };
  reviews: Record<string, { verdict: Verdict; session: string | null; report: string | null }>;
};

export type Activity = { at: string; text: string; level: 'info' | 'error' };

/**
 * One recorded take of the job's preview. Takes are never replaced: a new one supersedes the last.
 * opening → recording (Pi drives the browser) → trimming (ffmpeg) → done, or failed at any step.
 */
export type Video = {
  n: number; // take number, from 1
  file: string; // videos/001.mp4, relative to the job's folder
  session: string; // the Pi session key: video-1
  status: 'opening' | 'recording' | 'trimming' | 'done' | 'failed';
  commit: string | null; // the job's HEAD the take shows, once the take has read it
  startedAt: string;
  endedAt: string | null;
  summary: string | null; // Pi's description of what the video shows
  error: string | null;
};

export const VIDEO_ACTIVE: Video['status'][] = ['opening', 'recording', 'trimming'];

export type Job = {
  id: string; // 003-csv-export
  number: number;
  title: string;
  request: string;
  source: string | null; // issues/003-csv-export.md when submitted from a file
  stage: Stage;
  createdAt: string;
  updatedAt: string;
  spec: string | null;
  gitBranch: string;
  worktree: string; // absolute
  neonBranch: string;
  neonBranchId: string | null;
  expiresAt: string | null;
  port: number;
  previewUrl: string;
  preview: PreviewProcess | null; // the running preview's process group
  created: { worktree: boolean; gitBranch: boolean; neonBranch: boolean }; // what this job made, so discard removes only that
  migration: string | null; // migrations/003-csv-export.sql when the job adds one
  rounds: Round[];
  sessions: SessionMeta[];
  videos: Video[]; // oldest first; the last one is current
  activity: Activity[];
  error: string | null;
  failedIn: Stage | null; // the stage a failed job stopped in
  mergeCommit: string | null;
};

/** A normalized, redacted entry in a role's conversation. */
export type TranscriptItem =
  | { type: 'prompt'; at: string; text: string }
  | { type: 'assistant'; at: string; text: string; thinking: string; stopReason: string; error: string | null }
  | { type: 'tool_call'; at: string; id: string; name: string; args: unknown }
  | { type: 'tool_result'; at: string; id: string; name: string; output: string; isError: boolean; durationMs: number | null }
  | { type: 'note'; at: string; text: string; level: 'info' | 'error' }
  | { type: 'result'; at: string; status: 'done' | 'failed'; text: string; usage: Usage };

export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .slice(0, 4)
    .join('-');
  return slug || 'job';
}

/** The first line of a request, without a markdown heading marker. */
export function titleOf(request: string): string {
  const first = request.trim().split('\n')[0]?.replace(/^#+\s*/, '').trim();
  if (!first) fail('A request needs at least one line of text');
  return first.length > 90 ? `${first.slice(0, 89)}…` : first;
}

export class JobStore extends EventEmitter {
  readonly dir: string;
  private jobs = new Map<string, Job>();

  constructor(root: string) {
    super();
    this.dir = path.join(root, STATE_DIR, 'jobs');
    fs.mkdirSync(this.dir, { recursive: true });
    for (const name of fs.readdirSync(this.dir).sort()) {
      const file = path.join(this.dir, name, 'job.json');
      if (fs.existsSync(file)) this.jobs.set(name, JSON.parse(fs.readFileSync(file, 'utf8')));
    }
  }

  all(): Job[] {
    return [...this.jobs.values()].sort((a, b) => a.number - b.number);
  }

  get(id: string): Job {
    return this.jobs.get(id) ?? fail(`No job ${id}`);
  }

  has(id: string): boolean {
    return this.jobs.has(id);
  }

  jobDir(id: string): string {
    return path.join(this.dir, id);
  }

  /** Claim the next job number by creating its folder. */
  claim(title: string): { id: string; number: number } {
    for (;;) {
      const numbers = fs.readdirSync(this.dir).map((n) => Number(n.slice(0, 3))).filter(Number.isInteger);
      const number = Math.max(0, ...numbers) + 1;
      if (number > 999) fail('Job numbers are exhausted (999). Run `software-factory clean` to start over.');
      const id = `${String(number).padStart(3, '0')}-${slugify(title)}`;
      try {
        fs.mkdirSync(path.join(this.dir, id));
        for (const sub of ['sessions', 'pi', 'logs']) fs.mkdirSync(path.join(this.dir, id, sub));
        return { id, number };
      } catch (error: any) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  }

  save(job: Job): void {
    job.updatedAt = new Date().toISOString();
    this.jobs.set(job.id, job);
    const file = path.join(this.dir, job.id, 'job.json');
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(job, null, 2) + '\n');
    fs.renameSync(`${file}.tmp`, file);
    this.emit('job', job);
  }

  log(job: Job, text: string, level: Activity['level'] = 'info'): void {
    job.activity.push({ at: new Date().toISOString(), text, level });
    this.save(job);
  }

  appendTranscript(jobId: string, session: string, item: TranscriptItem): void {
    fs.appendFileSync(path.join(this.dir, jobId, 'sessions', `${session}.jsonl`), JSON.stringify(item) + '\n');
    this.emit('item', { job: jobId, session, item });
  }

  /** The redacted text so far while a reply streams. Not stored: the finished message replaces it. */
  emitDelta(jobId: string, session: string, kind: 'text' | 'thinking', text: string): void {
    this.emit('delta', { job: jobId, session, kind, text });
  }

  transcript(jobId: string, session: string): TranscriptItem[] {
    if (!/^[a-z0-9-]+$/.test(session)) fail(`Bad session name ${session}`);
    const file = path.join(this.dir, jobId, 'sessions', `${session}.jsonl`);
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }

  logFile(jobId: string, step: string): string {
    return path.join(this.dir, jobId, 'logs', `${step}.log`);
  }

  /** A finished video take's video, or a failure when the take has none. */
  videoFile(jobId: string, n: number): string {
    const video = this.get(jobId).videos.find((d) => d.n === n) ?? fail(`${jobId} has no video take ${n}`);
    if (video.status !== 'done') fail(`Video take ${n} of ${jobId} is ${video.status}, not done`);
    return path.join(this.dir, jobId, video.file);
  }

  /** Forget every job: used by `software-factory clean` after it has removed their resources. */
  removeAll(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.jobs.clear();
  }
}
