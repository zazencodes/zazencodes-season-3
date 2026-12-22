/**
 * Newsletter Send, Send test and the send check, through Brevo's Email
 * Campaigns API. Every call goes through brevoApi with injected BrevoDeps.
 */
import type { BrevoStatus, SendCheck } from "../../shared/api";
import { SENDER } from "../../shared/constants";
import { contentBlockers } from "../../shared/send-blockers";
import { type BrevoDeps, BrevoError, brevoApi } from "../brevo/client";
import { type EmailContent, renderEmail } from "../email/render";
import {
  ConflictError,
  countSubscribed,
  getNewsletter,
  markFailed,
  markSending,
  markSent,
  setCampaignId,
  type StoredNewsletter,
} from "./store";

/** The hosted lane's Brevo functions, injected so tests can stand them in. */
export interface SendDeps {
  brevo: BrevoDeps;
  listName: string;
  getBrevoStatus: (db: D1Database, deps: BrevoDeps, listName: string) => Promise<BrevoStatus>;
  syncFromBrevo: (db: D1Database, deps: BrevoDeps, now: Date) => Promise<void>;
  ensureBrevoList: (db: D1Database, deps: BrevoDeps, listName: string) => Promise<number>;
  now: () => Date;
}

/** Brevo's campaign as GET /emailCampaigns/{id} reports it (the fields used here). */
export interface BrevoCampaign {
  id: number;
  status: "draft" | "sent" | "archive" | "queued" | "suspended" | "in_process";
  sentDate?: string;
}

async function createCampaign(
  deps: BrevoDeps,
  name: string,
  content: EmailContent,
  listId: number | null,
): Promise<number> {
  const { subject, html } = renderEmail(content);
  const created = await brevoApi<{ id: number }>(deps, "POST", "/emailCampaigns", {
    name,
    subject,
    sender: SENDER,
    htmlContent: html,
    ...(listId === null ? {} : { recipients: { listIds: [listId] } }),
  });
  return created.id;
}

/**
 * Puts the email in a new Brevo draft campaign with no recipients and sends it
 * with Brevo's test send. Leaving out emailTo delivers to Brevo's test list
 * only; Brevo rejects an empty emailTo array.
 */
export async function sendTestEmail(deps: BrevoDeps, name: string, content: EmailContent): Promise<number> {
  const id = await createCampaign(deps, `Test: ${name}`, content, null);
  await brevoApi(deps, "POST", `/emailCampaigns/${id}/sendTest`, {});
  return id;
}

function newsletterBlockers(n: StoredNewsletter): string[] {
  const blockers: string[] = [];
  if (n.status === "sent") blockers.push("This newsletter has been sent");
  if (n.status === "sending") blockers.push("This newsletter is being sent");
  return [...blockers, ...contentBlockers(n)];
}

export async function sendCheck(db: D1Database, deps: SendDeps, id: number): Promise<SendCheck> {
  const newsletter = await getNewsletter(db, id);
  const recipientCount = await countSubscribed(db);
  const status = await deps.getBrevoStatus(db, deps.brevo, deps.listName);
  const blockers = newsletterBlockers(newsletter);
  if (recipientCount === 0) blockers.push(`${deps.listName} has no Subscribed people`);
  blockers.push(...status.problems);
  return { listName: deps.listName, recipientCount, blockers };
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");

/**
 * Sends a draft to the environment's Brevo list, once. Reads unsubscribes from
 * Brevo first and refuses if the recipient count changed. A failed newsletter
 * can be sent again by the owner: Brevo's campaign is checked first, and a campaign
 * Brevo has already sent or is sending is never sent again.
 */
export async function sendNewsletter(
  db: D1Database,
  deps: SendDeps,
  id: number,
  confirmedCount: number,
): Promise<StoredNewsletter> {
  const before = await getNewsletter(db, id);
  if (before.status !== "draft" && before.status !== "failed") throw new ConflictError("Only a draft or a failed send can be sent");

  await deps.syncFromBrevo(db, deps.brevo, deps.now());
  const check = await sendCheck(db, deps, id);
  if (check.recipientCount !== confirmedCount) {
    throw new ConflictError(
      `The number of recipients changed from ${confirmedCount} to ${check.recipientCount}. Check the new count and send again.`,
    );
  }
  if (check.blockers.length > 0) throw new ConflictError(check.blockers.join("; "));

  const listId = await deps.ensureBrevoList(db, deps.brevo, deps.listName);
  const sent = { listName: deps.listName, recipientCount: confirmedCount };
  await markSending(db, id, before.status, deps.now());

  let campaignId = before.brevoCampaignId;
  try {
    if (campaignId !== null) {
      const campaign = await brevoApi<BrevoCampaign>(deps.brevo, "GET", `/emailCampaigns/${campaignId}`);
      if (campaign.status === "sent" || campaign.status === "in_process" || campaign.status === "queued") {
        await markSent(db, id, { ...sent, sentAt: campaign.sentDate ?? deps.now().toISOString() });
        return getNewsletter(db, id);
      }
      if (campaign.status !== "draft") {
        throw new Error(`Brevo reports campaign ${campaignId} as ${campaign.status}; nothing was sent again`);
      }
    } else {
      campaignId = await createCampaign(
        deps.brevo,
        `Newsletter ${id}: ${before.subject}`,
        { subject: before.subject, previewText: before.previewText, body: before.body },
        listId,
      );
      await setCampaignId(db, id, campaignId);
    }
    await brevoApi(deps.brevo, "POST", `/emailCampaigns/${campaignId}/sendNow`);
    await markSent(db, id, { ...sent, sentAt: deps.now().toISOString() });
  } catch (error) {
    await markFailed(db, id, { ...sent, reason: await failureReason(deps.brevo, campaignId, error) }, deps.now());
  }
  return getNewsletter(db, id);
}

/** Brevo's reason, with the campaign's state as Brevo reports it now. */
async function failureReason(deps: BrevoDeps, campaignId: number | null, error: unknown): Promise<string> {
  if (campaignId === null || !(error instanceof BrevoError)) return reason(error);
  try {
    const campaign = await brevoApi<BrevoCampaign>(deps, "GET", `/emailCampaigns/${campaignId}`);
    return `${reason(error)}. Brevo reports campaign ${campaignId} as ${campaign.status}.`;
  } catch (stateError) {
    return `${reason(error)}. Brevo's state for campaign ${campaignId} could not be read: ${reason(stateError)}`;
  }
}
