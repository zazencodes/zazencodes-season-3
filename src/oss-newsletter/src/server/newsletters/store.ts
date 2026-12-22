/** Newsletters and welcome emails in D1. */
import type { NewsletterUpdate, WelcomeUpdate } from "../../shared/api";
import type { EmailDocument, Newsletter, NewsletterStatus, WelcomeEmail } from "../../shared/types";
import { renderDocument } from "../email/document";

export const EMPTY_DOCUMENT: EmailDocument = { type: "doc", content: [{ type: "paragraph" }] };

interface NewsletterRow {
  id: number;
  subject: string;
  preview_text: string;
  body_json: string;
  status: NewsletterStatus;
  brevo_campaign_id: number | null;
  list_name: string | null;
  recipient_count: number | null;
  sent_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredNewsletter extends Newsletter {
  brevoCampaignId: number | null;
}

const toNewsletter = (r: NewsletterRow): StoredNewsletter => ({
  id: r.id,
  subject: r.subject,
  previewText: r.preview_text,
  body: JSON.parse(r.body_json),
  status: r.status,
  listName: r.list_name,
  recipientCount: r.recipient_count,
  sentAt: r.sent_at,
  failureReason: r.failure_reason,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  brevoCampaignId: r.brevo_campaign_id,
});

/** The API shape, without Brevo's campaign id. */
export function publicNewsletter(n: StoredNewsletter): Newsletter {
  const { brevoCampaignId: _, ...rest } = n;
  return rest;
}

export class NotFoundError extends Error {}
export class ConflictError extends Error {}
export class BadRequestError extends Error {}

export async function listNewsletters(db: D1Database): Promise<StoredNewsletter[]> {
  const { results } = await db
    .prepare("SELECT * FROM newsletters ORDER BY COALESCE(sent_at, updated_at) DESC, id DESC")
    .all<NewsletterRow>();
  return results.map(toNewsletter);
}

export async function getNewsletter(db: D1Database, id: number): Promise<StoredNewsletter> {
  const row = await db.prepare("SELECT * FROM newsletters WHERE id = ?").bind(id).first<NewsletterRow>();
  if (!row) throw new NotFoundError(`Newsletter ${id} not found`);
  return toNewsletter(row);
}

export async function createNewsletter(
  db: D1Database,
  now: Date,
  content: { subject: string; previewText: string; body: EmailDocument },
): Promise<StoredNewsletter> {
  const at = now.toISOString();
  const row = await db
    .prepare(
      "INSERT INTO newsletters (subject, preview_text, body_json, status, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?) RETURNING *",
    )
    .bind(content.subject, content.previewText, JSON.stringify(content.body), at, at)
    .first<NewsletterRow>();
  return toNewsletter(row!);
}

/** Checks an update's fields, rendering the body so an invalid one is refused. */
function checkUpdate(update: NewsletterUpdate | WelcomeUpdate): void {
  const allowed = new Set(["subject", "previewText", "body"]);
  for (const key of Object.keys(update)) {
    if (!allowed.has(key)) throw new BadRequestError(`Unknown field: ${key}`);
  }
  if (update.subject !== undefined && typeof update.subject !== "string") throw new BadRequestError("subject must be text");
  if (update.previewText !== undefined && typeof update.previewText !== "string") throw new BadRequestError("previewText must be text");
  if (update.body !== undefined) renderDocument(update.body);
}

export async function updateDraft(db: D1Database, id: number, update: NewsletterUpdate, now: Date): Promise<StoredNewsletter> {
  checkUpdate(update);
  const current = await getNewsletter(db, id);
  if (current.status !== "draft") throw new ConflictError("Only drafts can be edited");
  const row = await db
    .prepare(
      "UPDATE newsletters SET subject = ?, preview_text = ?, body_json = ?, updated_at = ? WHERE id = ? AND status = 'draft' RETURNING *",
    )
    .bind(
      update.subject ?? current.subject,
      update.previewText ?? current.previewText,
      JSON.stringify(update.body ?? current.body),
      now.toISOString(),
      id,
    )
    .first<NewsletterRow>();
  if (!row) throw new ConflictError("Only drafts can be edited");
  return toNewsletter(row);
}

export async function deleteDraft(db: D1Database, id: number): Promise<void> {
  const current = await getNewsletter(db, id);
  if (current.status !== "draft") throw new ConflictError("Only drafts can be deleted");
  await db.prepare("DELETE FROM newsletters WHERE id = ? AND status = 'draft'").bind(id).run();
}

export async function duplicateNewsletter(db: D1Database, id: number, now: Date): Promise<StoredNewsletter> {
  const source = await getNewsletter(db, id);
  return createNewsletter(db, now, { subject: source.subject, previewText: source.previewText, body: source.body });
}

/** Moves a draft (or a failed send being retried) to 'sending'. Refuses if another send got there first. */
export async function markSending(db: D1Database, id: number, from: "draft" | "failed", now: Date): Promise<void> {
  const result = await db
    .prepare("UPDATE newsletters SET status = 'sending', failure_reason = NULL, updated_at = ? WHERE id = ? AND status = ?")
    .bind(now.toISOString(), id, from)
    .run();
  if (result.meta.changes !== 1) throw new ConflictError("This newsletter is no longer ready to send");
}

export async function setCampaignId(db: D1Database, id: number, campaignId: number): Promise<void> {
  await db.prepare("UPDATE newsletters SET brevo_campaign_id = ? WHERE id = ?").bind(campaignId, id).run();
}

export async function markSent(
  db: D1Database,
  id: number,
  sent: { listName: string; recipientCount: number; sentAt: string },
): Promise<void> {
  await db
    .prepare(
      "UPDATE newsletters SET status = 'sent', list_name = ?, recipient_count = ?, sent_at = ?, failure_reason = NULL, updated_at = ? WHERE id = ?",
    )
    .bind(sent.listName, sent.recipientCount, sent.sentAt, sent.sentAt, id)
    .run();
}

export async function markFailed(
  db: D1Database,
  id: number,
  failed: { listName: string; recipientCount: number; reason: string },
  now: Date,
): Promise<void> {
  await db
    .prepare(
      "UPDATE newsletters SET status = 'failed', list_name = ?, recipient_count = ?, failure_reason = ?, updated_at = ? WHERE id = ?",
    )
    .bind(failed.listName, failed.recipientCount, failed.reason, now.toISOString(), id)
    .run();
}

export async function countSubscribed(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM subscribers WHERE status = 'subscribed'").first<{ n: number }>();
  return row!.n;
}

// --- welcome emails ---

interface WelcomeRow {
  position: 1 | 2 | 3;
  subject: string;
  preview_text: string;
  body_json: string;
  delay_days: number;
  updated_at: string;
}

const toWelcome = (r: WelcomeRow): WelcomeEmail => ({
  position: r.position,
  subject: r.subject,
  previewText: r.preview_text,
  body: JSON.parse(r.body_json),
  delayDays: r.delay_days,
  updatedAt: r.updated_at,
});

export function parsePosition(value: string): 1 | 2 | 3 {
  if (value !== "1" && value !== "2" && value !== "3") throw new NotFoundError(`Welcome email ${value} not found`);
  return Number(value) as 1 | 2 | 3;
}

export async function listWelcomeEmails(db: D1Database): Promise<WelcomeEmail[]> {
  const { results } = await db.prepare("SELECT * FROM welcome_emails ORDER BY position").all<WelcomeRow>();
  return results.map(toWelcome);
}

export async function getWelcomeEmail(db: D1Database, position: 1 | 2 | 3): Promise<WelcomeEmail> {
  const row = await db.prepare("SELECT * FROM welcome_emails WHERE position = ?").bind(position).first<WelcomeRow>();
  if (!row) throw new NotFoundError(`Welcome email ${position} not found`);
  return toWelcome(row);
}

export async function updateWelcomeEmail(
  db: D1Database,
  position: 1 | 2 | 3,
  update: WelcomeUpdate,
  now: Date,
): Promise<WelcomeEmail> {
  checkUpdate(update);
  const current = await getWelcomeEmail(db, position);
  const row = await db
    .prepare("UPDATE welcome_emails SET subject = ?, preview_text = ?, body_json = ?, updated_at = ? WHERE position = ? RETURNING *")
    .bind(
      update.subject ?? current.subject,
      update.previewText ?? current.previewText,
      JSON.stringify(update.body ?? current.body),
      now.toISOString(),
      position,
    )
    .first<WelcomeRow>();
  return toWelcome(row!);
}
