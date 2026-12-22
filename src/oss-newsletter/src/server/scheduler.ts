import { syncFromBrevo } from "./brevo/sync";
import { loadConfig } from "./config";
import type { Env } from "./env";
import { sendDue } from "./subscribers/mail";

export async function runScheduler(env: Env, now: Date, request: typeof fetch = fetch): Promise<void> {
  const deps = { config: loadConfig(env), fetch: request };
  await syncFromBrevo(env.DB, deps, now);
  await sendDue(env.DB, deps, now);
}
