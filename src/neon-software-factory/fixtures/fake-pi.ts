#!/usr/bin/env node
// Test fixture: a stand-in for `pi --mode json` that makes no model calls. It writes the same JSONL
// event shapes Pi documents (docs/json.md) and does deterministic work so the factory can be tested.
//
// It reads its role from --name "<job> <session>":
//   spec                 replies with a spec built from the request
//   builder-r<N>         writes features/<job>.md; resolves merge conflicts by keeping both sides
//   reviewer-<name>-r<N> replies VERDICT: PASS, or CHANGES once when FAKE_PI_CHANGES lists "<slug>:<name>"
//   video-<N>             drives the browser command named in its prompt (fixtures/fake-agent-browser.ts in
//                        tests) and describes the video; "video-edits" in the spec makes it change a file,
//                        "video-reads-env" makes it read the worktree .env
// FAKE_PI_FAIL lists "<slug>:<session>" entries that end in a provider error.
// --mode rpc answers get_available_models with three fixture models (docs/rpc.md) and runs until stopped.
// Each run records its --model and --thinking in the session file, so tests can see what a worker ran with.
// "echo-provider-key" makes the builder print FACTORY_TEST_KEY, which tests put in factory/.env.
// "slow-build" in a request slows that job's event stream; "slow-video" slows only its video sessions.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const sep = argv.indexOf('--');
const prompt = sep >= 0 ? argv.slice(sep + 1).join(' ') : '';

if (flag('--mode') === 'rpc') {
  const models = [
    { id: 'model', name: 'Fixture Model', provider: 'fixture', reasoning: false, contextWindow: 128000 },
    { id: 'thinker', name: 'Fixture Thinker', provider: 'fixture', reasoning: true, contextWindow: 200000 },
    { id: 'deep', name: 'Fixture Deep', provider: 'other', reasoning: true, contextWindow: 1000000, apiKey: 'sk-fixture-never-shown',
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' } },
  ];
  let input = '';
  process.stdin.setEncoding('utf8').on('data', (chunk: string) => {
    input += chunk;
    let nl: number;
    while ((nl = input.indexOf('\n')) >= 0) {
      const command = JSON.parse(input.slice(0, nl));
      input = input.slice(nl + 1);
      const ok = command.type === 'get_available_models';
      process.stdout.write(JSON.stringify(ok
        ? { type: 'response', command: command.type, success: true, data: { models } }
        : { type: 'response', command: command.type, success: false, error: `fake pi does not support ${command.type}` }) + '\n');
    }
  });
} else {
  if (flag('--mode') !== 'json') throw new Error('fake pi supports --mode json and --mode rpc only');
  const sessionFile = flag('--session') ?? '';
  const [jobId, sessionKey] = (flag('--name') ?? '').split(' ');
  const model = flag('--model') ?? '';
  const slug = jobId.replace(/^\d{3}-/, '');
  const delay = /slow-build/.test(prompt) || (sessionKey.startsWith('video-') && /slow-video/.test(prompt)) ? 40 : 0;
  const list = (name: string) => (process.env[name] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const cwd = process.cwd();

  const sleep = (ms: number) => (ms ? Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) : undefined);
  const emit = (event: unknown) => {
    process.stdout.write(JSON.stringify(event) + '\n');
    sleep(delay);
  };
  const usage = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: (input * 3 + output * 15) / 1e6 } });
  const assistant = (content: unknown[], stopReason: string, extra = {}) => ({ role: 'assistant', content, api: 'fixture', provider: 'fixture', model, usage: usage(1200, 180), stopReason, timestamp: Date.now(), ...extra });

  // Continuing a session: Pi appends to the same file. Record each run so tests can see continuity.
  const continued = sessionFile && fs.existsSync(sessionFile);
  if (sessionFile) fs.appendFileSync(sessionFile, JSON.stringify({ type: 'fixture-run', session: sessionKey, model, thinking: flag('--thinking'), at: new Date().toISOString() }) + '\n');

  emit({ type: 'session', version: 3, id: crypto.randomUUID(), timestamp: new Date().toISOString(), cwd });
  emit({ type: 'agent_start' });
  emit({ type: 'turn_start' });
  const user = { role: 'user', content: prompt, timestamp: Date.now() };
  emit({ type: 'message_start', message: user });
  emit({ type: 'message_end', message: user });

  let callNo = 0;
  function tool(name: string, args: Record<string, unknown>, run: () => { text: string; isError?: boolean }) {
    const id = `call_${++callNo}`;
    const call = { type: 'toolCall', id, name, arguments: args };
    emit({ type: 'message_start', message: assistant([], 'pending') });
    emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'toolcall_start', contentIndex: 0, id, toolName: name } });
    emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'toolcall_delta', contentIndex: 0, delta: JSON.stringify(args) } });
    emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'toolcall_end', contentIndex: 0, toolCall: call } });
    const msg = assistant([call], 'toolUse');
    emit({ type: 'message_end', message: msg });
    emit({ type: 'tool_execution_start', toolCallId: id, toolName: name, args });
    const started = Date.now();
    const out = run();
    const result = { content: [{ type: 'text', text: out.text }], details: {} };
    emit({ type: 'tool_execution_end', toolCallId: id, toolName: name, result, isError: Boolean(out.isError), durationMs: Date.now() - started });
    const tr = { role: 'toolResult', toolCallId: id, toolName: name, content: result.content, isError: Boolean(out.isError), timestamp: Date.now() };
    emit({ type: 'message_start', message: tr });
    emit({ type: 'message_end', message: tr });
    emit({ type: 'turn_end', message: msg, toolResults: [tr] });
    emit({ type: 'turn_start' });
  }

  function bash(command: string) {
    return tool('bash', { command }, () => {
      const r = spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8', env: process.env });
      return { text: `${r.stdout}${r.stderr}`.trim() || '(no output)', isError: r.status !== 0 };
    });
  }

  function read(file: string) {
    return tool('read', { path: file }, () => {
      const abs = path.resolve(cwd, file);
      return fs.existsSync(abs) ? { text: fs.readFileSync(abs, 'utf8').slice(0, 4000) } : { text: `ENOENT: ${file}`, isError: true };
    });
  }

  function write(file: string, content: string) {
    return tool('write', { path: file, content }, () => {
      fs.mkdirSync(path.dirname(path.resolve(cwd, file)), { recursive: true });
      fs.writeFileSync(path.resolve(cwd, file), content);
      return { text: `Wrote ${content.length} bytes to ${file}` };
    });
  }

  function finish(text: string, thinking = '') {
    emit({ type: 'message_start', message: assistant([], 'pending') });
    if (thinking) {
      emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'thinking_start', contentIndex: 0 } });
      emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: thinking } });
    }
    const idx = thinking ? 1 : 0;
    emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'text_start', contentIndex: idx } });
    for (const chunk of text.match(/[\s\S]{1,40}/g) ?? []) {
      emit({ type: 'message_update', usage: usage(0, 0), assistantMessageEvent: { type: 'text_delta', contentIndex: idx, delta: chunk } });
    }
    const content = [...(thinking ? [{ type: 'thinking', thinking }] : []), { type: 'text', text }];
    const msg = assistant(content, 'stop');
    emit({ type: 'message_end', message: msg });
    emit({ type: 'turn_end', message: msg, toolResults: [] });
    emit({ type: 'agent_end', messages: [msg], willRetry: false });
    emit({ type: 'agent_settled', aborted: false });
  }

  if (list('FAKE_PI_FAIL').includes(`${slug}:${sessionKey}`)) {
    const msg = assistant([], 'error', { errorMessage: 'simulated provider error: 529 overloaded' });
    emit({ type: 'message_start', message: msg });
    emit({ type: 'message_end', message: msg });
    emit({ type: 'agent_end', messages: [msg], willRetry: false });
    emit({ type: 'agent_settled', aborted: false });
    process.exit(0);
  }

  const request = /Feature request \([^)]*\)\s*\n([\s\S]*)$/.exec(prompt)?.[1].trim() ?? '';
  const title = request.split('\n')[0].replace(/^#+\s*/, '') || /^# (.+)$/m.exec(prompt)?.[1] || jobId;
  const round = Number(/-r(\d+)$/.exec(sessionKey)?.[1] ?? '0');

  if (sessionKey === 'spec') {
    read('AGENTS.md');
    const body = request.split('\n').slice(1).join('\n').trim();
    finish(`# ${title}\n\n## Goal\n${body.split('\n\n')[0] || title}\n\n## Behavior\n${body || title}\n\n## Implementation notes\nFollow AGENTS.md. ${/needs-migration/.test(request) ? `Data change in one migration, migrations/${jobId}.sql.` : 'No migration.'}\n\n## Acceptance criteria\n- [ ] ${title} works in the preview\n- [ ] Checks pass\n\n## Out of scope\nAnything the request does not mention.`, 'Reading the repo conventions before writing the spec.');
  } else if (sessionKey.startsWith('builder-')) {
    bash('echo "task database: $DATABASE_URL"');
    if (/echo-provider-key/.test(prompt)) bash('echo "provider key: $FACTORY_TEST_KEY"');
    const conflicts = /conflicts in:\n((?:- .+\n)+)/.exec(prompt);
    if (conflicts) {
      const files = conflicts[1].trim().split('\n').map((l) => l.slice(2));
      for (const file of files) {
        tool('edit', { path: file, note: 'keep both sides' }, () => {
          const text = fs.readFileSync(path.resolve(cwd, file), 'utf8');
          fs.writeFileSync(path.resolve(cwd, file), text.replace(/^(<<<<<<<|=======|>>>>>>>).*\n/gm, ''));
          return { text: `Resolved ${file}` };
        });
      }
      if (fs.existsSync(path.join(cwd, 'package.json'))) bash('npm run --silent migrate');
      finish(`Resolved the conflicts in ${files.join(', ')} by keeping both sides.${continued ? ' (continued session)' : ''}`);
    } else if (round > 1) {
      const file = `features/${jobId}.md`;
      tool('edit', { path: file }, () => {
        fs.mkdirSync(path.join(cwd, 'features'), { recursive: true });
        fs.appendFileSync(path.join(cwd, file), `\nRound ${round}: addressed the review findings.\n`);
        return { text: `Edited ${file}` };
      });
      finish(`Addressed the findings in round ${round}.${continued ? ' (continued session)' : ''}`);
    } else {
      read('AGENTS.md');
      write(`features/${jobId}.md`, `# ${title}\n\nBuilt by the fixture builder.\n`);
      if (/needs-migration/.test(prompt)) write(`migrations/${jobId}.sql`, `-- ${title}\ncreate table ${slug.replace(/-/g, '_')} (id integer);\n`);
      if (/leak-credential/.test(prompt)) bash('echo "url=$DATABASE_URL" > config.txt');
      if (/leave-listener/.test(prompt)) {
        // Starts a server on the job's port in its own session and forgets it, as a careless builder might.
        tool('bash', { command: 'node -e "<listen on $PORT>" &' }, () => {
          const child = spawn(process.execPath, ['-e', `require('node:http').createServer((q, r) => r.end('stray')).listen(${Number(process.env.PORT)})`], { detached: true, stdio: 'ignore' });
          child.unref();
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
          return { text: `started pid ${child.pid}` };
        });
      }
      if (fs.existsSync(path.join(cwd, 'NOTES.md')) && /touch-notes/.test(prompt)) {
        tool('edit', { path: 'NOTES.md' }, () => {
          fs.appendFileSync(path.join(cwd, 'NOTES.md'), `${jobId}\n`);
          return { text: 'Edited NOTES.md' };
        });
      }
      finish(`Wrote features/${jobId}.md.`);
    }
  } else if (sessionKey.startsWith('reviewer-')) {
    const reviewer = sessionKey.replace(/^reviewer-/, '').replace(/-r\d+$/, '');
    read('AGENTS.md');
    if (round === 1 && list('FAKE_PI_CHANGES').includes(`${slug}:${reviewer}`)) {
      finish(`VERDICT: CHANGES\n\n## Findings\n1. features/${jobId}.md:1 The ${reviewer} fixture asks for one more pass.\n\n## Notes\nNone.`);
    } else {
      finish(`VERDICT: PASS\n\n## Findings\nNone.\n\n## Notes\nThe ${reviewer} fixture found nothing blocking in round ${round}.`);
    }
  } else if (sessionKey.startsWith('video-')) {
    const browser = /`(.+) snapshot -i`/.exec(prompt)?.[1];
    if (!browser) throw new Error('fake pi: the video prompt names no browser command');
    bash(`${browser} snapshot -i`);
    bash(`${browser} click @e1`);
    if (/video-reads-env/.test(prompt)) read('.env');
    if (/video-edits/.test(prompt)) write('features/video-edit.md', 'Changed during the video.\n');
    finish(`The video shows ${title} working in the preview.`);
  } else {
    throw new Error(`fake pi: unknown session ${sessionKey}`);
  }
}
