import { CONFIRMATIONS_PER_24H } from "../../shared/constants";
import type { SubscriberSource } from "../../shared/types";
import { sha256Hex } from "../auth";
import type { BrevoDeps } from "../brevo/client";
import { mirrorPending } from "../brevo/lists";
import type { Config } from "../config";
import { renderConfirmationEmail } from "../email/render";
import { deliver, sendDue } from "./mail";

export function address(value: unknown) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  const [local] = email.split("@");
  if (
    email.length > 254 ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  )
    return null;
  return /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    email,
  )
    ? email
    : null;
}

type Deps = BrevoDeps & { config: Config };

export async function signup(db: D1Database, deps: Deps, email: string, source: SubscriberSource, now: Date) {
  const token = crypto.randomUUID();
  const hash = await sha256Hex(token);
  const message = renderConfirmationEmail(`${deps.config.publicBaseUrl}/confirm?token=${token}`);
  const time = now.toISOString();
  // Reserve the log slot in the same transaction as token replacement, before contacting Brevo.
  const [, , log] = await db.batch<{ id: number; optOut: number }>([
    db
      .prepare(
        `INSERT INTO subscribers(email,status,source,signed_up_at) VALUES(?,'pending',?,?)
     ON CONFLICT(email) DO NOTHING`,
      )
      .bind(email, source, time),
    db
      .prepare(
        `INSERT INTO confirmation_tokens(token_hash,subscriber_id,created_at)
     SELECT ?,id,? FROM subscribers WHERE email=? AND status IN ('pending','unsubscribed')
     AND (SELECT count(*) FROM mail_log WHERE recipient=? AND type='confirmation' AND sent_at>?)<?`,
      )
      .bind(hash, time, email, email, new Date(+now - 86400000).toISOString(), CONFIRMATIONS_PER_24H),
    db
      .prepare(
        `INSERT INTO mail_log(recipient,type,subject,html,sent_at,result,error)
     SELECT ?,'confirmation',?,?,?,'failed','Send incomplete' FROM confirmation_tokens WHERE token_hash=?
     RETURNING id, (SELECT transactional_opt_out FROM subscribers WHERE email=?) AS optOut`,
      )
      .bind(email, message.subject, message.html, time, hash, email),
  ]);
  if (!log.results.length) return;
  const outcome = await deliver(deps, email, "confirmation", message, log.results[0].optOut === 1);
  await db
    .prepare("UPDATE mail_log SET result=?,error=?,brevo_message_id=? WHERE id=?")
    .bind(outcome.result, outcome.error, outcome.messageId, log.results[0].id)
    .run();
}

export async function confirm(db: D1Database, deps: Deps, token: string, now: Date) {
  const hash = await sha256Hex(token);
  // The trigger subscribes and schedules welcome 1 atomically with consuming the link.
  const id = await db
    .prepare(
      `UPDATE confirmation_tokens SET used_at=?
   WHERE token_hash=? AND used_at IS NULL AND replaced_at IS NULL RETURNING subscriber_id`,
    )
    .bind(now.toISOString(), hash)
    .first<number>("subscriber_id");
  if (!id) {
    const used = await db
      .prepare("SELECT used_at FROM confirmation_tokens WHERE token_hash=?")
      .bind(hash)
      .first("used_at");
    return used ? "used" : "replaced";
  }
  await mirrorPending(db, deps, deps.config.brevoListName);
  await sendDue(db, deps, now, id);
  return "confirmed";
}
