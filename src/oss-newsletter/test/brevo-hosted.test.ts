import { env } from "cloudflare:test";
import { it, expect } from "vitest";
import { getBrevoStatus } from "../src/server/brevo/status";
import { syncFromBrevo } from "../src/server/brevo/sync";
import { SENDER } from "../src/shared/constants";
import { fixtureBrevo, testLists } from "./brevo-fixtures";
import data from "./fixtures/brevo/hosted.json";

it("reports setup and creates the environment list", async () => {
  const { deps, calls } = fixtureBrevo("test", {
    "GET /account": { status: 200, body: data.account },
    "GET /senders": { status: 200, body: { senders: [{ ...data.senders.senders[0], ...SENDER }] } },
    [`GET /senders/domains/${SENDER.email.split("@")[1]}`]: { status: 200, body: data.domain },
    "GET /contacts/lists?limit=50&offset=0": { status: 200, body: { lists: [], count: 0 } },
    "GET /contacts/folders?limit=1&offset=0": { status: 200, body: data.folders },
    "POST /contacts/lists": { status: 201, body: { id: 4 } },
  });
  expect(await getBrevoStatus(env.DB, deps, "Example Weekly Test")).toEqual({
    apiKey: "valid",
    senderVerified: true,
    sendingDomainAuthenticated: true,
    listId: 4,
    problems: [],
  });
  expect(calls.at(-1)?.body).toEqual({ name: "Example Weekly Test", folderId: 1 });
  const invalid = fixtureBrevo("test", { "GET /account": { status: 401, body: { message: "unauthorized" } } });
  expect((await getBrevoStatus(env.DB, invalid.deps, "Example Weekly Test")).problems).toHaveLength(1);
});

it("syncs both blocklists, unlinks contacts and advances the cursor", async () => {
  const db = env.DB;
  const start = "2026-12-15T12:00:00.000Z";
  const now = new Date("2026-12-15T12:05:00Z");
  const emails = ["reader@example.com", ...data.blocked.contacts.map((c) => c.email)];
  for (const email of emails)
    await db
      .prepare("INSERT INTO subscribers(email,status,source,signed_up_at) VALUES(?,'subscribed','signup',?)")
      .bind(email, start)
      .run();
  const { deps, calls } = fixtureBrevo("test", {
    "GET /contacts/lists?limit=50&offset=0": { status: 200, body: testLists },
    [`GET /contacts?modifiedSince=${encodeURIComponent(start)}&limit=100&offset=0`]: {
      status: 200,
      body: data.changed,
    },
    [`GET /contacts?modifiedSince=${encodeURIComponent(now.toISOString())}&limit=100&offset=0`]: {
      status: 200,
      body: data.empty,
    },
    "GET /contacts/reader%40example.com/campaignStats": { status: 200, body: data.complaint },
    "GET /smtp/blockedContacts?startDate=2026-12-15&endDate=2026-12-15&limit=100&offset=0": {
      status: 200,
      body: data.blocked,
    },
    ...Object.fromEntries(emails.map((email) => ["PUT /contacts/" + encodeURIComponent(email), { status: 204 }])),
  });
  await syncFromBrevo(db, deps, now);
  await syncFromBrevo(db, deps, new Date(+now + 60000));
  expect(calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual(
    Array(4).fill({ unlinkListIds: [4] }),
  );
  expect(await db.prepare("SELECT status,blocked_reason FROM subscribers ORDER BY id").raw()).toEqual([
    ["blocked", "spam_complaint"],
    ["unsubscribed", null],
    ["blocked", "hard_bounce"],
    ["blocked", "spam_complaint"],
  ]);
});
