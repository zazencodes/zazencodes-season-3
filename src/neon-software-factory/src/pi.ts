// One Pi session: Pi runs as a noninteractive subprocess in JSON mode and the factory reads its
// event stream (docs: pi-coding-agent docs/json.md). Every event becomes a redacted transcript item.
//
//   pi --mode json --session <file> --name "<job> <session>" --model <model> --thinking <level> --tools <list> [args] -- <prompt>
import fs from 'node:fs';
import type { Config } from './config.ts';
import type { TranscriptItem, Usage } from './jobs.ts';
import { Cancelled, FactoryError, fail, startGroup, stopGroup, tail } from './proc.ts';
import type { Env } from './proc.ts';
import type { Redactor } from './redact.ts';
import { LineRedactor, redactDeep } from './redact.ts';

export type PiSession = {
  pi: Config['pi'];
  model: string;
  thinking: string; // off, minimal, low, medium, high, xhigh or max
  name: string; // "003-csv-export builder-r1"
  cwd: string;
  env: Env;
  tools: string[];
  prompt: string;
  sessionFile: string; // Pi's own session file; reusing it continues the conversation
  stderrLog: string;
  redact: Redactor;
  signal: AbortSignal;
  onItem: (item: TranscriptItem) => void;
  /** The full redacted text of the block being streamed so far (not just the new piece). */
  onDelta: (kind: 'text' | 'thinking', text: string) => void;
};

export type PiResult = { text: string; usage: Usage };

const MAX_PROMPT = 400_000; // stays well under the OS argument limit
const MAX_TOOL_OUTPUT = 20_000;

export function piArgs(s: Pick<PiSession, 'pi' | 'model' | 'thinking' | 'name' | 'tools' | 'sessionFile' | 'prompt'>): string[] {
  return [
    ...s.pi.command,
    '--mode', 'json',
    '--session', s.sessionFile,
    '--name', s.name,
    '--model', s.model,
    '--thinking', s.thinking,
    '--tools', s.tools.join(','),
    ...s.pi.args,
    '--',
    s.prompt,
  ];
}

const now = () => new Date().toISOString();

function textOf(content: unknown, type: 'text' | 'thinking'): string {
  if (typeof content === 'string') return type === 'text' ? content : '';
  if (!Array.isArray(content)) return '';
  return content
    .filter((b: any) => b?.type === type)
    .map((b: any) => (type === 'text' ? b.text : b.thinking) ?? '')
    .join('');
}

/** Tool output, redacted before it is cut so a secret at the cut cannot survive half-masked. */
function toolOutput(result: any, redact: Redactor): string {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = redact(parts.map((p: any) => (p?.type === 'text' ? p.text : p?.type === 'image' ? '[image]' : '')).join('\n'));
  return text.length > MAX_TOOL_OUTPUT ? `${text.slice(0, MAX_TOOL_OUTPUT)}\n… (${text.length - MAX_TOOL_OUTPUT} more characters)` : text;
}

/** Turns Pi's JSONL events into transcript items and tracks the run's outcome. */
export class PiStream {
  private s: Pick<PiSession, 'redact' | 'onItem' | 'onDelta'>;
  last: { text: string; stopReason: string; error: string | null } | null = null;
  usage: Usage = { input: 0, output: 0, cost: 0 };
  settled = false;
  aborted = false;
  // Streamed text so far, per block. Redacting the whole text each time catches secrets split across deltas.
  private streamed = { text: '', thinking: '' };

  constructor(s: Pick<PiSession, 'redact' | 'onItem' | 'onDelta'>) {
    this.s = s;
  }

  private item(item: TranscriptItem) {
    this.s.onItem(redactDeep(item, this.s.redact));
  }

  handle(event: any): void {
    switch (event?.type) {
      case 'message_start':
        this.streamed = { text: '', thinking: '' };
        return;
      case 'message_update': {
        const e = event.assistantMessageEvent ?? {};
        const kind = e.type === 'text_delta' ? 'text' : e.type === 'thinking_delta' ? 'thinking' : null;
        if (kind) {
          this.streamed[kind] += String(e.delta ?? '');
          this.s.onDelta(kind, this.s.redact(this.streamed[kind]));
        }
        return;
      }
      case 'message_end': {
        const m = event.message ?? {};
        if (m.role !== 'assistant') return; // the prompt is recorded by the factory; tool results come from tool_execution_end
        const u = m.usage ?? {};
        this.usage.input += Number(u.input) || 0;
        this.usage.output += Number(u.output) || 0;
        this.usage.cost += Number(u.cost?.total) || 0;
        const text = textOf(m.content, 'text');
        this.last = { text, stopReason: m.stopReason ?? 'unknown', error: m.errorMessage ?? null };
        this.item({ type: 'assistant', at: now(), text, thinking: textOf(m.content, 'thinking'), stopReason: this.last.stopReason, error: this.last.error });
        return;
      }
      case 'tool_execution_start':
        this.item({ type: 'tool_call', at: now(), id: String(event.toolCallId), name: String(event.toolName), args: event.args ?? {} });
        return;
      case 'tool_execution_end':
        this.item({
          type: 'tool_result', at: now(), id: String(event.toolCallId), name: String(event.toolName),
          output: toolOutput(event.result, this.s.redact), isError: Boolean(event.isError), durationMs: event.durationMs ?? null,
        });
        return;
      case 'auto_retry_start':
        this.item({ type: 'note', at: now(), level: 'info', text: `Retrying (attempt ${event.attempt} of ${event.maxAttempts}): ${event.errorMessage ?? ''}` });
        return;
      case 'auto_retry_end':
        if (!event.success) this.item({ type: 'note', at: now(), level: 'error', text: `Retries failed: ${event.finalError ?? ''}` });
        return;
      case 'compaction_start':
        this.item({ type: 'note', at: now(), level: 'info', text: `Compacting the conversation (${event.reason})` });
        return;
      case 'compaction_end':
        if (event.errorMessage) this.item({ type: 'note', at: now(), level: 'error', text: `Compaction failed: ${event.errorMessage}` });
        return;
      case 'agent_settled':
        this.settled = true;
        this.aborted = Boolean(event.aborted);
        return;
      default:
        return; // session header, agent/turn boundaries, queue and state events
    }
  }

  /** The final reply, or a FactoryError saying why the session did not succeed. */
  outcome(exit: { code: number | null; signal: string | null }, stderr: string): string {
    const hint = stderr.trim() ? `\n${tail(this.s.redact(stderr), 15)}` : '';
    if (exit.code !== 0) fail(`Pi exited with ${exit.code ?? exit.signal}${hint}`);
    if (!this.last) fail(`Pi finished without a reply${hint}`);
    if (this.aborted) fail('The Pi session was aborted');
    if (this.last.stopReason === 'error' || this.last.stopReason === 'aborted') {
      fail(`The model call failed (${this.last.stopReason}): ${this.s.redact(this.last.error ?? 'no message')}`);
    }
    if (this.last.stopReason === 'length') fail('The reply hit the model output limit before it finished');
    if (!this.last.text.trim()) fail('The final reply was empty');
    return this.s.redact(this.last.text);
  }
}

export function runPi(s: PiSession): Promise<PiResult> {
  if (s.prompt.length > MAX_PROMPT) fail(`The prompt for ${s.name} is ${s.prompt.length} characters, over the ${MAX_PROMPT} limit`);
  if (s.signal.aborted) return Promise.reject(new Cancelled());
  const stream = new PiStream(s);
  s.onItem(redactDeep({ type: 'prompt', at: now(), text: s.prompt } as TranscriptItem, s.redact));

  return new Promise((resolve, reject) => {
    const child = startGroup(piArgs(s), { cwd: s.cwd, env: s.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const stderrLog = fs.createWriteStream(s.stderrLog, { flags: 'a' });
    const stderrLines = new LineRedactor(s.redact, (text) => stderrLog.write(text));
    let stderr = '';
    let buffer = '';
    let timedOut = false;
    let cancelled = false;

    // Strict JSONL: split on LF only (readline would also split on U+2028 inside strings).
    const consume = (line: string) => {
      const record = line.endsWith('\r') ? line.slice(0, -1) : line;
      if (!record.trim()) return;
      let event: unknown;
      try {
        event = JSON.parse(record);
      } catch {
        stream.handle({ type: 'unparsed' });
        s.onItem({ type: 'note', at: now(), level: 'error', text: `Unreadable output from Pi: ${s.redact(record).slice(0, 300)}` });
        return;
      }
      stream.handle(event);
    };
    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        consume(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    });
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
      stderrLines.push(chunk);
    });

    const onAbort = () => {
      cancelled = true;
      if (child.pid) void stopGroup(child.pid);
    };
    s.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) void stopGroup(child.pid);
    }, s.pi.timeoutMinutes * 60_000);

    child.on('error', (error) => {
      clearTimeout(timer);
      s.signal.removeEventListener('abort', onAbort);
      stderrLines.end();
      stderrLog.end();
      reject(new FactoryError(`Could not start Pi (${s.pi.command.join(' ')}): ${error.message}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      s.signal.removeEventListener('abort', onAbort);
      stderrLines.end();
      stderrLog.end();
      if (buffer) consume(buffer);
      if (cancelled) return reject(new Cancelled());
      if (timedOut) return reject(new FactoryError(`The Pi session ran past ${s.pi.timeoutMinutes} minutes and was stopped`));
      try {
        resolve({ text: stream.outcome({ code, signal }, stderr), usage: stream.usage });
      } catch (error) {
        reject(error);
      }
    });
  });
}
