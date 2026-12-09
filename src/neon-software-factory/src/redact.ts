// Keeps credentials out of everything the factory stores or shows: transcripts, logs, errors.
//
// Two layers: exact values the factory knows are secret (connection strings, their passwords,
// API keys in the environment) and patterns for anything shaped like a credential.

const PATTERNS: RegExp[] = [
  /postgres(?:ql)?:\/\/[^\s'"`<>]+/g, // any Postgres connection string
  /\bnpg_[A-Za-z0-9]{8,}\b/g, // Neon role passwords
  /\bnapi_[A-Za-z0-9]{16,}\b/g, // Neon API keys
  /\bsk-[A-Za-z0-9_-]{16,}\b/g, // OpenAI / Anthropic style keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, // GitHub tokens
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key ids
];

const SENSITIVE_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|DATABASE_URL|_URL_UNPOOLED|AUTH)/i;

export type Redactor = (text: string) => string;

/** Values from an environment whose names look sensitive. Short values are skipped: they would mask ordinary words. */
export function sensitiveValues(env: Record<string, string | undefined>): string[] {
  const values: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value && value.length >= 8 && SENSITIVE_NAME.test(name)) values.push(value);
  }
  return values;
}

/** The password inside a connection string, so it is masked even when printed on its own. */
export function urlSecrets(url: string): string[] {
  try {
    const parsed = new URL(url);
    return [url, decodeURIComponent(parsed.password)].filter((v) => v.length >= 6);
  } catch {
    return [url];
  }
}

/** Masks the given secrets exactly and, unless patterns is false, anything shaped like a credential. */
export function makeRedactor(secrets: string[], opts: { patterns: boolean } = { patterns: true }): Redactor {
  const exact = [...new Set(secrets.filter((s) => s && s.length >= 6))].sort((a, b) => b.length - a.length);
  return (text: string) => {
    let out = text;
    for (const secret of exact) out = out.split(secret).join('***');
    if (!opts.patterns) return out;
    for (const pattern of PATTERNS) {
      out = out.replace(pattern, (match) => (match.startsWith('postgres') ? match.replace(/:\/\/.*/, '://***') : '***'));
    }
    return out;
  };
}

/** Redact every string inside a JSON-like value. */
export function redactDeep<T>(value: T, redact: Redactor): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, redact);
    return out as T;
  }
  return value;
}

/**
 * Redacts output that arrives in chunks. A secret can straddle two chunks, so text is only released
 * a whole line at a time; end() releases the rest.
 */
export class LineRedactor {
  private pending = '';
  private redact: Redactor;
  private write: (text: string) => void;

  constructor(redact: Redactor, write: (text: string) => void) {
    this.redact = redact;
    this.write = write;
  }

  push(chunk: string): void {
    this.pending += chunk;
    const nl = this.pending.lastIndexOf('\n');
    if (nl < 0) {
      if (this.pending.length > 64_000) this.end(); // a very long line: release it rather than grow without bound
      return;
    }
    this.write(this.redact(this.pending.slice(0, nl + 1)));
    this.pending = this.pending.slice(nl + 1);
  }

  end(): void {
    if (this.pending) this.write(this.redact(this.pending));
    this.pending = '';
  }
}
