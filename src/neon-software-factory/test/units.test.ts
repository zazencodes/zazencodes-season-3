import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateConfig } from '../src/config.ts';
import { initialConfig } from '../src/init.ts';
import { initialModels, resolveModel, thinkingLevels, validateModels, workerNames } from '../src/models.ts';
import { slugify, titleOf } from '../src/jobs.ts';
import type { TranscriptItem } from '../src/jobs.ts';
import { PiStream, piArgs } from '../src/pi.ts';
import { FactoryError } from '../src/proc.ts';
import { parseSpec, parseVerdict, render } from '../src/prompts.ts';
import { LineRedactor, makeRedactor, redactDeep, sensitiveValues, urlSecrets } from '../src/redact.ts';

test('redaction masks known secrets, URL passwords and credential-shaped strings', () => {
  const url = 'postgresql://owner:npg_AbCdEf123456@ep-x.aws.neon.tech/neondb?sslmode=verify-full';
  const redact = makeRedactor([...urlSecrets(url), 'super-secret-api-value']);
  assert.equal(redact(`DATABASE_URL=${url}`), 'DATABASE_URL=***');
  assert.equal(redact('password is npg_AbCdEf123456'), 'password is ***');
  assert.equal(redact('key super-secret-api-value here'), 'key *** here');
  assert.equal(redact('other postgres://u:p@h/db done'), 'other postgres://*** done');
  assert.equal(redact('token sk-ant-api03-abcdefghijklmnop'), 'token ***');
  assert.equal(redact('nothing secret'), 'nothing secret');
  assert.deepEqual(redactDeep({ a: [url], b: 1 }, redact), { a: ['***'], b: 1 });
  assert.deepEqual(sensitiveValues({ OPENAI_API_KEY: 'abcdefghij', PORT: '3000', SHORT_KEY: 'abc' }), ['abcdefghij']);
});

test('templates fail on unknown placeholders and render known ones once', () => {
  assert.equal(render('Hi {{name}}, {{ name }}', { name: '{{x}}' }, 't'), 'Hi {{x}}, {{x}}');
  assert.throws(() => render('{{missing}}', {}, 'roles/x.md'), /roles\/x.md uses unknown placeholders: \{\{missing\}\}/);
});

test('reviewer verdicts and specs are parsed strictly', () => {
  assert.equal(parseVerdict('VERDICT: PASS\n\n## Findings\nNone.'), 'PASS');
  assert.equal(parseVerdict('**VERDICT: CHANGES**\n1. x'), 'CHANGES');
  assert.throws(() => parseVerdict('Looks good to me'), FactoryError);
  assert.equal(parseSpec('Here it is:\n# Title\n\nBody'), '# Title\n\nBody\n');
  assert.throws(() => parseSpec('no heading'), FactoryError);
});

test('job titles and ids come from the request', () => {
  assert.equal(titleOf('# Browse users by plan\n\nReplace…'), 'Browse users by plan');
  assert.equal(slugify('Browse users by plan tabs now'), 'browse-users-by-plan');
  assert.equal(slugify('!!!'), 'job');
});

test('the initial config validates, and broken configs fail with every problem listed', () => {
  const config = initialConfig({ name: 'My App', repoDir: '/x/my-app' });
  assert.equal(validateConfig(structuredClone(config)).worktreeDir, '../my-app-worktrees');
  const broken: any = structuredClone(config);
  delete broken.pi.timeoutMinutes;
  broken.workspace.env = { PORT: '{{port}}' };
  delete broken.video.recordEveryJob;
  delete broken.tools.video;
  assert.throws(() => validateConfig(broken), (e: Error) =>
    /pi\.timeoutMinutes/.test(e.message) && /\{\{databaseUrl\}\}/.test(e.message) && /video\.recordEveryJob/.test(e.message) && /tools\.video/.test(e.message));
  // Videos ship off, and recording every job needs them on.
  assert.equal(config.video.enabled, false);
  assert.equal(config.video.recordEveryJob, false);
  const everyJob: any = structuredClone(config);
  everyJob.video.recordEveryJob = true;
  assert.throws(() => validateConfig(everyJob), /video\.recordEveryJob needs video\.enabled/);
  everyJob.video.enabled = true;
  assert.equal(validateConfig(everyJob).video.recordEveryJob, true);
});

test('Pi is started noninteractively with JSON output and the prompt after --', () => {
  const args = piArgs({
    pi: { command: ['pi'], args: ['--no-skills'], timeoutMinutes: 1 },
    model: 'openai/gpt-5', thinking: 'high', name: '001-x spec', tools: ['read', 'ls'], sessionFile: '/s.jsonl', prompt: '- starts with a dash',
  });
  assert.deepEqual(args, ['pi', '--mode', 'json', '--session', '/s.jsonl', '--name', '001-x spec', '--model', 'openai/gpt-5', '--thinking', 'high', '--tools', 'read,ls', '--no-skills', '--', '- starts with a dash']);
});

function stream() {
  const items: TranscriptItem[] = [];
  const deltas: string[] = [];
  const redact = makeRedactor(['hunter2-secret']);
  const s = new PiStream({ redact, onItem: (i) => items.push(i), onDelta: (_, t) => deltas.push(t) });
  return { s, items, deltas };
}

test('the Pi event stream becomes redacted transcript items and a final reply', () => {
  const { s, items, deltas } = stream();
  s.handle({ type: 'session', version: 3, id: 'x' });
  s.handle({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'pass hunter2-secret' } });
  s.handle({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'echo hunter2-secret' } });
  s.handle({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: { content: [{ type: 'text', text: 'hunter2-secret' }] }, isError: false, durationMs: 4 });
  s.handle({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, errorMessage: '529' });
  s.handle({ type: 'message_end', message: { role: 'user', content: 'ignored' } });
  s.handle({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Done.' }], stopReason: 'stop', usage: { input: 10, output: 5, cost: { total: 0.01 } } } });
  s.handle({ type: 'agent_settled', aborted: false });
  assert.deepEqual(deltas, ['pass ***']);
  assert.deepEqual(items.map((i) => i.type), ['tool_call', 'tool_result', 'note', 'assistant']);
  assert.ok(!JSON.stringify(items).includes('hunter2'));
  assert.equal(s.outcome({ code: 0, signal: null }, ''), 'Done.');
  assert.deepEqual(s.usage, { input: 10, output: 5, cost: 0.01 });
});

test('a failed model call fails the session even when Pi exits 0', () => {
  const { s } = stream();
  s.handle({ type: 'message_end', message: { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'rate limited' } });
  assert.throws(() => s.outcome({ code: 0, signal: null }, ''), /The model call failed \(error\): rate limited/);
  const empty = stream();
  assert.throws(() => empty.s.outcome({ code: 0, signal: null }, ''), /without a reply/);
  assert.throws(() => empty.s.outcome({ code: 2, signal: null }, 'boom hunter2-secret'), (e: Error) => /exited with 2/.test(e.message) && !e.message.includes('hunter2'));
});

test('a secret split across stream deltas never reaches the live view unmasked', () => {
  const { s, deltas } = stream();
  s.handle({ type: 'message_start', message: { role: 'assistant' } });
  for (const delta of ['the password is hun', 'ter2-sec', 'ret, done']) s.handle({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta } });
  assert.ok(deltas.every((d) => !d.includes('hunter2-secret')));
  assert.equal(deltas.at(-1), 'the password is ***, done');
});

test('chunked output is redacted a whole line at a time', () => {
  const out: string[] = [];
  const lines = new LineRedactor(makeRedactor(['hunter2-secret']), (t) => out.push(t));
  for (const chunk of ['url hunt', 'er2-se', 'cret\nnext hunter2-', 'secret']) lines.push(chunk);
  lines.end();
  assert.equal(out.join(''), 'url ***\nnext ***');
});

test('exact-only redaction ignores credential-shaped text that is not a known secret', () => {
  const exact = makeRedactor(['hunter2-secret'], { patterns: false });
  assert.equal(exact('postgres://localhost/test'), 'postgres://localhost/test');
  assert.equal(exact('x hunter2-secret'), 'x ***');
});

test('models.json ships GPT Sol with every worker on the default, and a worker can override either half', () => {
  const config = initialConfig({ name: 'My App', repoDir: '/x/my-app' });
  assert.deepEqual(workerNames(config), ['spec-writer', 'builder', 'reviewer-code-quality', 'reviewer-security', 'reviewer-edge-cases', 'video']);
  const models = validateModels(initialModels(config), config);
  assert.deepEqual(models.default, { model: 'openai/gpt-6.2-sol', thinking: 'medium' });
  assert.ok(Object.values(models.workers).every((w) => w.model === 'default' && w.thinking === 'default'));
  assert.deepEqual(resolveModel(models, 'builder'), { model: 'openai/gpt-6.2-sol', thinking: 'medium' });
  models.workers.builder = { model: 'anthropic/claude-opus', thinking: 'default' };
  models.workers['reviewer-security'] = { model: 'default', thinking: 'xhigh' };
  assert.deepEqual(resolveModel(models, 'builder'), { model: 'anthropic/claude-opus', thinking: 'medium' });
  assert.deepEqual(resolveModel(models, 'reviewer-security'), { model: 'openai/gpt-6.2-sol', thinking: 'xhigh' });
});

test('broken models.json fails with every problem listed, and only the known settings are kept', () => {
  const config = initialConfig({ name: 'My App', repoDir: '/x/my-app' });
  const broken: any = initialModels(config);
  broken.default.model = 'default';
  broken.default.thinking = 'default';
  delete broken.workers.video;
  broken.workers.builder.thinking = 'huge';
  broken.workers['reviewer-ux'] = { model: 'default', thinking: 'default' };
  assert.throws(() => validateModels(broken, config), (e: Error) =>
    /default\.model must be a Pi model/.test(e.message) && /default\.thinking/.test(e.message) && /workers\.video is missing/.test(e.message)
    && /workers\.builder\.thinking/.test(e.message) && /workers\.reviewer-ux is not a worker/.test(e.message));
  const extra: any = initialModels(config);
  extra.note = 'not a setting';
  extra.workers.builder.extra = true;
  assert.deepEqual(validateModels(extra, config), initialModels(config));
});

test('thinking levels follow the model: none without reasoning, standard through high, extended only when mapped', () => {
  assert.deepEqual(thinkingLevels({ reasoning: false }), ['off']);
  assert.deepEqual(thinkingLevels({ reasoning: true }), ['off', 'minimal', 'low', 'medium', 'high']);
  assert.deepEqual(thinkingLevels({ reasoning: true, thinkingLevelMap: { off: null, minimal: null, xhigh: 'xhigh', max: 'max' } }), ['low', 'medium', 'high', 'xhigh', 'max']);
});
