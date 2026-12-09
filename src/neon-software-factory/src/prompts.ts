// Role prompts live in the target repo at factory/roles/<role>.md so they can be read and changed.
// Placeholders are {{name}}; an unknown or missing placeholder fails loudly.
import fs from 'node:fs';
import path from 'node:path';
import { FACTORY_DIR } from './config.ts';
import { fail } from './proc.ts';

export function render(template: string, values: Record<string, string | number>, source: string): string {
  const missing = new Set<string>();
  const out = template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, name: string) => {
    if (!(name in values)) {
      missing.add(name);
      return '';
    }
    return String(values[name]);
  });
  if (missing.size) fail(`${source} uses unknown placeholders: ${[...missing].map((m) => `{{${m}}}`).join(', ')}`);
  return out;
}

export function rolePrompt(root: string, role: string, values: Record<string, string | number>): string {
  const file = path.join(root, FACTORY_DIR, 'roles', `${role}.md`);
  if (!fs.existsSync(file)) fail(`Missing role prompt ${path.relative(root, file)}`);
  return render(fs.readFileSync(file, 'utf8'), values, path.relative(root, file));
}

/** A reviewer's report starts with VERDICT: PASS or VERDICT: CHANGES. */
export function parseVerdict(report: string): 'PASS' | 'CHANGES' {
  const first = report.trim().split('\n')[0].replace(/[*_`]/g, '').trim();
  const match = /^VERDICT:\s*(PASS|CHANGES)$/i.exec(first);
  if (!match) fail(`The review does not start with "VERDICT: PASS" or "VERDICT: CHANGES" (first line: "${first.slice(0, 80)}")`);
  return match[1].toUpperCase() as 'PASS' | 'CHANGES';
}

/** A spec is markdown that starts with a "# " title. Text before the title is dropped. */
export function parseSpec(reply: string): string {
  const start = reply.search(/^# /m);
  if (start < 0) fail('The spec writer did not return a markdown spec starting with a "# " title');
  return reply.slice(start).trim() + '\n';
}
