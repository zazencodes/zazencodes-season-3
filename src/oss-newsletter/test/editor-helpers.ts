import { env } from "cloudflare:test";
import { adminApp } from "../src/server/admin";
import { sha256Hex } from "../src/server/auth";
import type { BrevoStatus } from "../src/shared/api";
import type { EmailDocument } from "../src/shared/types";

/** A signed-in request to the admin API, with a session made directly in D1. */
export async function signedIn() {
  const token = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO sessions (token_hash, created_at) VALUES (?, ?)")
    .bind(await sha256Hex(token), new Date().toISOString())
    .run();
  const cookie = `relink_session=${token}`;
  return (path: string, init: { method?: string; json?: unknown; body?: BodyInit } = {}) =>
    adminApp.request(
      path,
      {
        method: init.method ?? "GET",
        headers: { cookie, ...(init.json === undefined ? {} : { "content-type": "application/json" }) },
        body: init.json === undefined ? init.body : JSON.stringify(init.json),
      },
      env,
    );
}

export const doc = (...content: unknown[]): EmailDocument => ({ type: "doc", content });
export const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

export const READY_STATUS: BrevoStatus = {
  apiKey: "valid",
  sendingDomainAuthenticated: true,
  senderVerified: true,
  listId: 7,
  problems: [],
};

export async function addSubscribers(statuses: string[]) {
  for (const status of statuses) {
    await env.DB.prepare(
      "INSERT INTO subscribers (email, status, source, signed_up_at) VALUES (?, ?, 'signup', '2026-12-15T00:00:00.000Z')",
    )
      .bind(`reader+${crypto.randomUUID()}@example.com`, status)
      .run();
  }
}
