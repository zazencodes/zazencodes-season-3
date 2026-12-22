import type { MailType, WelcomeEmail } from "../../shared/types";
import { brevoApi, BrevoError, sendTransactionalEmail, type BrevoDeps } from "../brevo/client";
import { renderEmail, type RenderedEmail } from "../email/render";

export async function deliver(
  deps: BrevoDeps,
  to: string,
  type: MailType,
  email: RenderedEmail,
  liftBlock: boolean,
) {
  try {
    if (liftBlock) {
      try {
        await brevoApi(deps, "DELETE", `/smtp/blockedContacts/${encodeURIComponent(to)}`);
      } catch (error) {
        if (!(error instanceof BrevoError && error.status === 404)) throw error;
      }
    }
    const { messageId } = await sendTransactionalEmail(deps, { to, ...email, tags: [type] });
    return { result: "accepted", messageId, error: null } as const;
  } catch (error) {
    return { result: "failed", messageId: null, error: String(error) } as const;
  }
}

interface Delivery {
  id: number;
  email: string;
  position: WelcomeEmail["position"];
  subject: string;
  preview_text: string;
  body_json: string;
}

const retryDelay = 15 * 60000;

export async function sendDue(db: D1Database, deps: BrevoDeps, now: Date, subscriberId: number | null = null) {
  const started = Date.now();
  const time = now.toISOString();
  const stale = new Date(+now - retryDelay).toISOString();
  const { results } = await db
    .prepare(
      `SELECT d.id,s.email,d.position,w.subject,w.preview_text,w.body_json
 FROM welcome_deliveries d JOIN subscribers s ON s.id=d.subscriber_id
 JOIN welcome_emails w ON w.position=d.position
 WHERE s.status='subscribed' AND d.status IN ('scheduled','failed') AND d.due_at<=?
 AND (d.claimed_at IS NULL OR d.claimed_at<?) AND (? IS NULL OR s.id=?)
 ORDER BY d.due_at`,
    )
    .bind(time, stale, subscriberId, subscriberId)
    .all<Delivery>();
  for (const row of results) {
    const email = renderEmail({
      subject: row.subject,
      previewText: row.preview_text,
      body: JSON.parse(row.body_json),
    });
    const claim = await db
      .prepare(
        `UPDATE welcome_deliveries SET claimed_at=?
     WHERE id=? AND status IN ('scheduled','failed') AND due_at<=?
     AND (claimed_at IS NULL OR claimed_at<?)
     AND subscriber_id IN (SELECT id FROM subscribers WHERE email=? AND status='subscribed')`,
      )
      .bind(time, row.id, time, stale, row.email)
      .run();
    if (!claim.meta.changes) continue;
    const type = `welcome_${row.position}` as const;
    const outcome = await deliver(deps, row.email, type, email, false);
    const finished = new Date(+now + (Date.now() - started));
    const sentAt = finished.toISOString();
    const log = db
      .prepare(
        `INSERT INTO mail_log(recipient,type,subject,html,sent_at,result,error,brevo_message_id)
   VALUES(?,?,?,?,?,?,?,?)`,
      )
      .bind(row.email, type, email.subject, email.html, sentAt, outcome.result, outcome.error, outcome.messageId);
    if (outcome.result === "failed") {
      await db.batch([
        log,
        db
          .prepare(
            `UPDATE welcome_deliveries SET status='failed',claimed_at=NULL,due_at=?
       WHERE id=? AND claimed_at=? AND status<>'cancelled'`,
          )
          .bind(new Date(+finished + retryDelay).toISOString(), row.id, time),
      ]);
      continue;
    }
    await db.batch([
      log,
      db
        .prepare(
          `UPDATE welcome_deliveries SET status='sent',sent_at=?,claimed_at=NULL
       WHERE id=? AND claimed_at=? AND status<>'cancelled'`,
        )
        .bind(sentAt, row.id, time),
      db
        .prepare(
          `INSERT INTO welcome_deliveries(subscriber_id,position,due_at,status)
       SELECT d.subscriber_id,w.position,strftime('%Y-%m-%dT%H:%M:%fZ',d.sent_at,'+'||w.delay_days||' days'),'scheduled'
       FROM welcome_deliveries d JOIN welcome_emails w ON w.position=d.position+1
       WHERE d.id=? AND d.status='sent' AND d.sent_at=?
       ON CONFLICT(subscriber_id,position) DO NOTHING`,
        )
        .bind(row.id, sentAt),
    ]);
  }
}
