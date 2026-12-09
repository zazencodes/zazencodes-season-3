// The dashboard server: static files, a small JSON API and one server-sent event stream.
// It listens on 127.0.0.1 only and rejects requests from other origins.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { VideoNotEnabled, setupPrompt } from './video.ts';
import type { Factory } from './factory.ts';
import type { Job } from './jobs.ts';
import { THINKING, workerNames } from './models.ts';
import { FactoryError } from './proc.ts';

const HERE = import.meta.dirname;
const DASHBOARD = path.resolve(HERE, '../dashboard');
const FONTS: Record<string, string> = {
  'plex-sans-400.woff2': '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2',
  'plex-sans-500.woff2': '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2',
  'plex-sans-600.woff2': '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2',
  'plex-mono-400.woff2': '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
  'plex-mono-500.woff2': '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2',
};
const STATIC: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/app.css': ['app.css', 'text/css'],
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function send(res: http.ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, { 'content-type': type.includes('/') && !type.includes('woff') ? `${type}; charset=utf-8` : type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

const json = (res: http.ServerResponse, status: number, body: unknown) => send(res, status, 'application/json', JSON.stringify(body));

/** A video, with single byte ranges: browsers fetch video in ranges, and Safari will not play without them. */
function sendVideo(req: http.IncomingMessage, res: http.ServerResponse, file: string) {
  const size = fs.statSync(file).size;
  const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { ...headers, 'content-length': size });
    return fs.createReadStream(file).pipe(res);
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  let start = NaN;
  let end = NaN;
  if (m?.[1]) {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  } else if (m?.[2]) {
    start = Math.max(0, size - Number(m[2])); // the last N bytes
    end = size - 1;
  }
  if (!(start <= end && start < size)) {
    res.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });
    return res.end();
  }
  res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
  fs.createReadStream(file, { start, end }).pipe(res);
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Send JSON');
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new HttpError(413, 'Request too large');
  }
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

type Issue = { path: string; title: string; text: string };

function listIssues(factory: Factory): Issue[] {
  const dir = path.join(factory.root, factory.config.issuesDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    return { path: `${factory.config.issuesDir}/${f}`, title: /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? f, text };
  });
}

export function startServer(factory: Factory, port: number): Promise<http.Server> {
  const clients = new Set<http.ServerResponse>();
  const previewUp = new Map<string, boolean>();
  const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

  const view = (job: Job) => ({ ...job, previewUp: previewUp.get(job.id) ?? false });
  const broadcast = (event: string, data: unknown) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(frame);
  };
  factory.store.on('job', (job: Job) => broadcast('job', view(job)));
  factory.store.on('item', (e) => broadcast('item', e));
  factory.store.on('delta', (e) => broadcast('delta', e));

  const poll = setInterval(async () => {
    for (const job of factory.store.all()) {
      const up = await factory.previewUp(job);
      if (previewUp.get(job.id) !== up) {
        previewUp.set(job.id, up);
        broadcast('job', view(job));
      }
    }
  }, 3000);
  const heartbeat = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n');
  }, 15000);

  const state = () => ({
    app: factory.config.app.name,
    repo: factory.root,
    mainBranch: factory.config.mainBranch,
    models: factory.models,
    workers: workerNames(factory.config),
    thinkingLevels: THINKING,
    reviewers: factory.config.workflow.reviewers,
    specApproval: factory.config.workflow.specApproval,
    maxBuildRounds: factory.config.workflow.maxBuildRounds,
    maxConcurrentJobs: factory.config.workflow.maxConcurrentJobs,
    video: { enabled: factory.config.video.enabled, recordEveryJob: factory.config.video.recordEveryJob },
    jobs: factory.store.all().map(view),
  });

  async function route(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!allowedHosts.has(String(req.headers.host))) throw new HttpError(403, 'Unexpected Host header');
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    const p = url.pathname;

    if (req.method === 'GET') {
      if (STATIC[p]) {
        const [file, type] = STATIC[p];
        return send(res, 200, type, fs.readFileSync(path.join(DASHBOARD, file)));
      }
      const font = /^\/fonts\/([a-z0-9-]+\.woff2)$/.exec(p);
      if (font && FONTS[font[1]]) {
        const file = path.resolve(HERE, '../node_modules', FONTS[font[1]]);
        res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'max-age=86400' });
        return res.end(fs.readFileSync(file));
      }
      if (p === '/api/state') return json(res, 200, state());
      if (p === '/api/issues') return json(res, 200, listIssues(factory));
      if (p === '/api/pi-models') return json(res, 200, await factory.piModels());
      if (p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': connected\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      const session = /^\/api\/jobs\/([a-z0-9-]+)\/sessions\/([a-z0-9-]+)$/.exec(p);
      if (session) {
        factory.store.get(session[1]);
        return json(res, 200, factory.store.transcript(session[1], session[2]));
      }
      const log = /^\/api\/jobs\/([a-z0-9-]+)\/logs\/([a-z0-9-]+)$/.exec(p);
      if (log) {
        factory.store.get(log[1]);
        const file = factory.store.logFile(log[1], log[2]);
        return send(res, 200, 'text/plain', fs.existsSync(file) ? fs.readFileSync(file, 'utf8').slice(-200_000) : '');
      }
      const video = /^\/api\/jobs\/([a-z0-9-]+)\/videos\/(\d+)\.mp4$/.exec(p);
      if (video) return sendVideo(req, res, factory.store.videoFile(video[1], Number(video[2])));
      throw new HttpError(404, `No page at ${p}`);
    }

    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && !allowedHosts.has(origin.replace(/^http:\/\//, ''))) throw new HttpError(403, 'Cross-origin request refused');
      const body = await readJson(req);
      if (p === '/api/jobs') {
        if (!Array.isArray(body.requests)) throw new HttpError(400, 'Expected { requests: [{ text, source? }] }');
        const jobs = factory.submit(body.requests.map((r: any) => ({ text: String(r?.text ?? ''), source: r?.source ? String(r.source) : null })));
        return json(res, 201, { jobs: jobs.map((j) => j.id) });
      }
      if (p === '/api/models') {
        const models = await factory.setModels(body);
        broadcast('models', models);
        return json(res, 200, models);
      }
      const action = /^\/api\/jobs\/([a-z0-9-]+)\/(approve|discard|approve-spec|update|retry)$/.exec(p);
      if (action) {
        const [, id, verb] = action;
        if (verb === 'approve') {
          // Respond once the approval is queued; the result arrives as job events.
          factory.approve(id).catch(() => {});
        } else if (verb === 'discard') {
          factory.discard(id).catch(() => {});
        } else if (verb === 'approve-spec') factory.approveSpec(id);
        else if (verb === 'retry') factory.retry(id);
        else factory.update(id);
        return json(res, 202, { ok: true });
      }
      const video = /^\/api\/jobs\/([a-z0-9-]+)\/video$/.exec(p);
      if (video) {
        try {
          factory.recordVideo(video[1]);
        } catch (error) {
          if (!(error instanceof VideoNotEnabled)) throw error;
          return json(res, 412, { error: 'Videos are not set up here', setupPrompt: factory.redactorFor(null)(setupPrompt(factory.root)) });
        }
        return json(res, 202, { ok: true });
      }
      throw new HttpError(404, `No action at ${p}`);
    }
    throw new HttpError(405, `Method ${req.method} not allowed`);
  }

  const server = http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : error instanceof FactoryError ? 409 : 500;
      if (status === 500) console.error(error);
      if (!res.headersSent) json(res, status, { error: factory.redactorFor(null)((error as Error).message) });
      else res.end();
    }
  });
  server.on('close', () => {
    clearInterval(poll);
    clearInterval(heartbeat);
    for (const res of clients) res.end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
