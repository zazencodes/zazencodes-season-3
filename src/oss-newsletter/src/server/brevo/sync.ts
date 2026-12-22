import { BREVO_LIST_NAME } from "../../shared/constants";
import type { Subscriber } from "../../shared/types";
import { brevoApi, type BrevoDeps } from "./client";
import { ensureBrevoList, mirrorPending } from "./lists";

interface Contact {
  email: string;
  modifiedAt: string;
  emailBlacklisted: boolean;
  listUnsubscribed?: number[];
}
interface Block {
  email: string;
  blockedAt: string;
  reason: { code: string };
}
interface CampaignStats {
  complaints?: { eventTime: string }[];
  hardBounces?: { eventTime: string }[];
}

async function* contacts<T>(deps: BrevoDeps, path: string) {
  for (let offset = 0; ; offset += 100) {
    const page = await brevoApi<{ contacts: T[]; count: number }>(
      deps,
      "GET",
      `${path}&limit=100&offset=${offset}`,
    );
    yield* page.contacts;
    if (offset + page.contacts.length >= page.count || page.contacts.length < 100) return;
  }
}

async function suppress(db: D1Database, email: string, date: string, reason: Subscriber["blockedReason"]) {
  const time = new Date(date).toISOString();
  await db
    .prepare(
      `UPDATE subscribers SET status=?,unsubscribed_at=?,blocked_at=?,blocked_reason=?,mirror_pending=1
    WHERE email=? AND status<>'blocked' AND (status<>'unsubscribed' OR ? IS NOT NULL)
    AND coalesce(confirmed_at,signed_up_at)<=?`,
    )
    .bind(
      reason ? "blocked" : "unsubscribed",
      reason ? null : time,
      reason ? time : null,
      reason,
      email,
      reason,
      time,
    )
    .run();
}

export async function syncFromBrevo(db: D1Database, deps: BrevoDeps, now: Date): Promise<void> {
  const since = await db
    .prepare(
      `SELECT coalesce((SELECT value FROM sync_state WHERE key='brevo_since'),
    min(signed_up_at)) AS since FROM subscribers`,
    )
    .first<string>("since");
  if (!since) return;
  const until = now.toISOString();
  const listName = BREVO_LIST_NAME[deps.config.environment];
  let listId: number | undefined;
  for await (const contact of contacts<Contact>(deps, `/contacts?modifiedSince=${encodeURIComponent(since)}`)) {
    if (!contact.emailBlacklisted) {
      if (!contact.listUnsubscribed?.length) continue;
      listId ??= await ensureBrevoList(db, deps, listName);
      if (!contact.listUnsubscribed.includes(listId)) continue;
    }
    const email = contact.email;
    if (!(await db.prepare("SELECT 1 FROM subscribers WHERE email=? AND status<>'blocked'").bind(email).first()))
      continue;
    const stats = await brevoApi<CampaignStats>(
      deps,
      "GET",
      `/contacts/${encodeURIComponent(email)}/campaignStats`,
    );
    for (const event of stats.complaints ?? []) await suppress(db, email, event.eventTime, "spam_complaint");
    for (const event of stats.hardBounces ?? []) await suppress(db, email, event.eventTime, "hard_bounce");
    await suppress(db, email, contact.modifiedAt, null);
  }
  // Brevo filters blocked contacts by whole days. Discard events before the precise cursor.
  for await (const block of contacts<Block>(
    deps,
    `/smtp/blockedContacts?startDate=${since.slice(0, 10)}&endDate=${until.slice(0, 10)}`,
  )) {
    // The endpoint returns newest first. Stop before requesting another page of old events.
    if (new Date(block.blockedAt).toISOString() < since) break;
    const code = block.reason.code;
    if (code === "unsubscribedViaEmail" || code === "unsubscribedViaApi" || code === "unsubscribedViaMA") {
      await db
        .prepare(
          `UPDATE subscribers SET transactional_opt_out=1 WHERE email=?
        AND coalesce(confirmed_at,signed_up_at)<=? AND status<>'blocked'`,
        )
        .bind(block.email, new Date(block.blockedAt).toISOString())
        .run();
    }
    await suppress(
      db,
      block.email,
      block.blockedAt,
      code === "hardBounce" ? "hard_bounce" : code === "contactFlaggedAsSpam" ? "spam_complaint" : null,
    );
  }
  await mirrorPending(db, deps, listName);
  await db
    .prepare(
      `INSERT INTO sync_state(key,value) VALUES('brevo_since',?)
    ON CONFLICT(key) DO UPDATE SET value=max(value,excluded.value)`,
    )
    .bind(until)
    .run();
}
