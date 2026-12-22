import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { sendCheck, sendNewsletter, sendTestEmail, type SendDeps } from "../src/server/newsletters/campaigns";
import { createNewsletter, getNewsletter, setCampaignId } from "../src/server/newsletters/store";
import type { BrevoStatus } from "../src/shared/api";
import { IMAGE_BASE_URL, SENDER } from "../src/shared/constants";
import type { Newsletter, WelcomeEmail } from "../src/shared/types";
import { fixtureBrevo, type FixtureRoute } from "./brevo-fixtures";
import { addSubscribers, doc, paragraph, READY_STATUS, signedIn } from "./editor-helpers";
import created from "./fixtures/brevo/email-campaign-created.json";
import draftCampaign from "./fixtures/brevo/email-campaign-draft.json";
import sendNowError from "./fixtures/brevo/send-now-error.json";
import sentCampaign from "./fixtures/brevo/email-campaign-sent.json";
import suspendedCampaign from "./fixtures/brevo/email-campaign-suspended.json";

describe("newsletter drafts", () => {
  it("creates, edits, duplicates and deletes a draft", async () => {
    const api = await signedIn();
    const draft: Newsletter = await (await api("/api/newsletters", { method: "POST" })).json();
    expect(draft).toMatchObject({ subject: "", previewText: "", status: "draft", sentAt: null });
    expect(draft).not.toHaveProperty("brevoCampaignId");

    const body = doc(paragraph("Hello"));
    const patched = await api(`/api/newsletters/${draft.id}`, { method: "PATCH", json: { subject: "Agents", body } });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ subject: "Agents", previewText: "", body });

    const copy: Newsletter = await (await api(`/api/newsletters/${draft.id}/duplicate`, { method: "POST" })).json();
    expect(copy).toMatchObject({ subject: "Agents", body, status: "draft" });
    expect(copy.id).not.toBe(draft.id);

    const list: Newsletter[] = await (await api("/api/newsletters")).json();
    expect(list.map((n) => n.id)).toEqual(expect.arrayContaining([draft.id, copy.id]));

    expect((await api(`/api/newsletters/${draft.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await api(`/api/newsletters/${draft.id}`)).status).toBe(404);
  });

  it("refuses a body outside the node set and unknown fields", async () => {
    const api = await signedIn();
    const draft: Newsletter = await (await api("/api/newsletters", { method: "POST" })).json();
    const bad = await api(`/api/newsletters/${draft.id}`, { method: "PATCH", json: { body: doc({ type: "table" }) } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Unsupported block: table" });
    expect((await api(`/api/newsletters/${draft.id}`, { method: "PATCH", json: { status: "sent" } })).status).toBe(400);
  });

  it("keeps a sent newsletter read-only, and duplicates it into a new draft", async () => {
    const api = await signedIn();
    const sent = await createNewsletter(env.DB, new Date(), { subject: "Sent one", previewText: "", body: doc(paragraph("Hi")) });
    await env.DB.prepare("UPDATE newsletters SET status = 'sent', sent_at = ?, list_name = 'Example Weekly Test', recipient_count = 2 WHERE id = ?")
      .bind("2026-12-15T10:00:00.000Z", sent.id)
      .run();
    expect((await api(`/api/newsletters/${sent.id}`, { method: "PATCH", json: { subject: "x" } })).status).toBe(409);
    expect((await api(`/api/newsletters/${sent.id}`, { method: "DELETE" })).status).toBe(409);
    expect(await (await api(`/api/newsletters/${sent.id}`)).json()).toMatchObject({
      status: "sent",
      sentAt: "2026-12-15T10:00:00.000Z",
      listName: "Example Weekly Test",
      recipientCount: 2,
    });
    const copy: Newsletter = await (await api(`/api/newsletters/${sent.id}/duplicate`, { method: "POST" })).json();
    expect(copy).toMatchObject({ subject: "Sent one", status: "draft", sentAt: null, listName: null, recipientCount: null });
  });
});

describe("welcome sequence routes", () => {
  it("lists the three emails and edits one", async () => {
    const api = await signedIn();
    const list: WelcomeEmail[] = await (await api("/api/welcome")).json();
    expect(list.map((e) => e.position)).toEqual([1, 2, 3]);
    const res = await api("/api/welcome/2", { method: "PATCH", json: { subject: "Guide 2, edited" } });
    expect(await res.json()).toMatchObject({ position: 2, subject: "Guide 2, edited", body: list[1].body });
    expect((await api("/api/welcome/4", { method: "PATCH", json: { subject: "x" } })).status).toBe(404);
  });
});

describe("preview", () => {
  it("returns the recipient HTML with the footer", async () => {
    const api = await signedIn();
    const res = await api("/api/preview", {
      method: "POST",
      json: { subject: "S", previewText: "P", body: doc(paragraph("Body text")), kind: "newsletter" },
    });
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("Body text");
    expect(html).toContain("{{ unsubscribe }}");
  });

  it("refuses an invalid body", async () => {
    const api = await signedIn();
    const res = await api("/api/preview", { method: "POST", json: { subject: "S", previewText: "", body: doc({ type: "x" }), kind: "welcome" } });
    expect(res.status).toBe(400);
  });
});

describe("images", () => {
  // A 3x2 PNG header and a 5x4 GIF header: enough bytes for the type and size.
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 5, 0, 4, 0, 0, 0, 0]);
  // SOI, an APP0 segment, then SOF0 with height 7 and width 9.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 7, 0, 9, 1, 1, 0x11, 0, 0, 0]);

  const upload = async (bytes: Uint8Array, name: string, type: string) => {
    const api = await signedIn();
    const form = new FormData();
    form.append("file", new File([bytes], name, { type }));
    return api("/api/images", { method: "POST", body: form });
  };

  it.each([
    [png, "png", 3, 2, "image/png"],
    [gif, "gif", 5, 4, "image/gif"],
    [jpeg, "jpg", 9, 7, "image/jpeg"],
  ] as const)("stores a %#: reads its size, saves it to R2 and records it", async (bytes, ext, width, height, contentType) => {
    const res = await upload(bytes, `a.${ext}`, contentType);
    expect(res.status).toBe(200);
    const body = await res.json<{ url: string; width: number; height: number }>();
    expect(body).toMatchObject({ width, height });
    expect(body.url).toMatch(new RegExp(`^${IMAGE_BASE_URL}/[0-9a-f-]+\\.${ext}$`));
    const key = body.url.slice(IMAGE_BASE_URL.length + 1);
    const object = await env.IMAGES.get(key);
    expect(object?.httpMetadata?.contentType).toBe(contentType);
    const row = await env.DB.prepare("SELECT content_type, width, height FROM images WHERE object_key = ?").bind(key).first();
    expect(row).toEqual({ content_type: contentType, width, height });
  });

  it("refuses anything that is not a JPEG, PNG or GIF, whatever its name", async () => {
    const res = await upload(new TextEncoder().encode("<svg></svg>"), "a.png", "image/png");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Images must be JPEG, PNG or GIF" });
  });
});

describe("send test", () => {
  it("creates a Brevo draft campaign with no recipients and sends it to the test list", async () => {
    const { deps, calls } = fixtureBrevo("test", {
      "POST /emailCampaigns": { status: 201, body: created },
      "POST /emailCampaigns/41/sendTest": { status: 204 },
    });
    await sendTestEmail(deps, "Welcome email 1", { subject: "Hi", previewText: "", body: doc(paragraph("Hello")) });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /emailCampaigns", "POST /emailCampaigns/41/sendTest"]);
    expect(calls[0].body).toMatchObject({ name: "Test: Welcome email 1", subject: "Hi", sender: SENDER });
    expect(calls[0].body.recipients).toBeUndefined();
    expect(calls[0].body.htmlContent).toContain("{{ unsubscribe }}");
    expect(calls[1].body).toEqual({});
  });
});

describe("send", () => {
  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM subscribers").run();
  });

  function deps(routes: Record<string, FixtureRoute>, status: BrevoStatus = READY_STATUS, onSync = async () => {}) {
    const brevo = fixtureBrevo("test", routes);
    const steps: string[] = [];
    const sendDeps: SendDeps = {
      brevo: brevo.deps,
      listName: "Example Weekly Test",
      getBrevoStatus: async () => status,
      syncFromBrevo: async () => {
        steps.push("sync");
        await onSync();
      },
      ensureBrevoList: async () => {
        steps.push("ensureList");
        return 7;
      },
      now: () => new Date("2026-12-15T14:00:00.000Z"),
    };
    return { sendDeps, calls: brevo.calls, steps };
  }

  const draft = (subject = "Agents in the loop", body = doc(paragraph("Hello"))) =>
    createNewsletter(env.DB, new Date(), { subject, previewText: "", body });

  it("lists every blocker", async () => {
    const n = await draft("", doc({ type: "paragraph" }));
    const { sendDeps } = deps({}, { ...READY_STATUS, problems: ["The sender is not verified"] });
    expect(await sendCheck(env.DB, sendDeps, n.id)).toEqual({
      listName: "Example Weekly Test",
      recipientCount: 0,
      blockers: ["The subject is empty", "The body is empty", "Example Weekly Test has no Subscribed people", "The sender is not verified"],
    });
  });

  it("counts only Subscribed people", async () => {
    await addSubscribers(["subscribed", "subscribed", "pending", "unsubscribed", "blocked"]);
    const n = await draft();
    expect(await sendCheck(env.DB, deps({}).sendDeps, n.id)).toEqual({ listName: "Example Weekly Test", recipientCount: 2, blockers: [] });
  });

  it("syncs from Brevo, then creates a campaign to the list and sends it once", async () => {
    await addSubscribers(["subscribed", "subscribed"]);
    const n = await draft();
    const { sendDeps, calls, steps } = deps({
      "POST /emailCampaigns": { status: 201, body: created },
      "POST /emailCampaigns/41/sendNow": { status: 204 },
    });
    const sent = await sendNewsletter(env.DB, sendDeps, n.id, 2);
    expect(steps).toEqual(["sync", "ensureList"]);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /emailCampaigns", "POST /emailCampaigns/41/sendNow"]);
    expect(calls[0].body).toMatchObject({ subject: "Agents in the loop", recipients: { listIds: [7] } });
    expect(calls[0].body.htmlContent).toContain("{{ unsubscribe }}");
    expect(sent).toMatchObject({ status: "sent", listName: "Example Weekly Test", recipientCount: 2, sentAt: "2026-12-15T14:00:00.000Z", brevoCampaignId: 41 });

    await expect(sendNewsletter(env.DB, sendDeps, n.id, 2)).rejects.toThrow("Only a draft or a failed send can be sent");
    expect(calls).toHaveLength(2);
  });

  it("refuses when the sync changed the recipient count", async () => {
    await addSubscribers(["subscribed", "subscribed"]);
    const n = await draft();
    const { sendDeps, calls } = deps({}, READY_STATUS, async () => {
      await env.DB.prepare("UPDATE subscribers SET status = 'unsubscribed' WHERE id = (SELECT MIN(id) FROM subscribers)").run();
    });
    await expect(sendNewsletter(env.DB, sendDeps, n.id, 2)).rejects.toThrow("changed from 2 to 1");
    expect(calls).toHaveLength(0);
    expect((await getNewsletter(env.DB, n.id)).status).toBe("draft");
  });

  it("refuses while Brevo setup has problems", async () => {
    await addSubscribers(["subscribed"]);
    const n = await draft();
    const { sendDeps, calls } = deps({}, { ...READY_STATUS, problems: ["The API key is invalid"] });
    await expect(sendNewsletter(env.DB, sendDeps, n.id, 1)).rejects.toThrow("The API key is invalid");
    expect(calls).toHaveLength(0);
  });

  it("stores Brevo's reason and the campaign's true state when the send fails", async () => {
    await addSubscribers(["subscribed"]);
    const n = await draft();
    const { sendDeps } = deps({
      "POST /emailCampaigns": { status: 201, body: created },
      "POST /emailCampaigns/41/sendNow": { status: 403, body: sendNowError },
      "GET /emailCampaigns/41": { status: 200, body: draftCampaign },
    });
    const failed = await sendNewsletter(env.DB, sendDeps, n.id, 1);
    expect(failed.status).toBe("failed");
    expect(failed.failureReason).toBe(
      "Brevo 403 permission_denied: Your account is under validation. Please contact our support team. Brevo reports campaign 41 as draft.",
    );
  });

  it("on retry, sends the same draft campaign again without creating another", async () => {
    await addSubscribers(["subscribed"]);
    const n = await draft();
    await setCampaignId(env.DB, n.id, 41);
    await env.DB.prepare("UPDATE newsletters SET status = 'failed', failure_reason = 'x' WHERE id = ?").bind(n.id).run();
    const { sendDeps, calls } = deps({
      "GET /emailCampaigns/41": { status: 200, body: draftCampaign },
      "POST /emailCampaigns/41/sendNow": { status: 204 },
    });
    const sent = await sendNewsletter(env.DB, sendDeps, n.id, 1);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /emailCampaigns/41", "POST /emailCampaigns/41/sendNow"]);
    expect(sent).toMatchObject({ status: "sent", failureReason: null });
  });

  it("on retry, never resends a campaign Brevo already sent", async () => {
    await addSubscribers(["subscribed"]);
    const n = await draft();
    await setCampaignId(env.DB, n.id, 41);
    await env.DB.prepare("UPDATE newsletters SET status = 'failed', failure_reason = 'x' WHERE id = ?").bind(n.id).run();
    const { sendDeps, calls } = deps({ "GET /emailCampaigns/41": { status: 200, body: sentCampaign } });
    const sent = await sendNewsletter(env.DB, sendDeps, n.id, 1);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /emailCampaigns/41"]);
    expect(sent).toMatchObject({ status: "sent", sentAt: "2026-12-15T14:00:05.000Z" });
  });

  it("on retry, leaves a campaign in any other state alone and says so", async () => {
    await addSubscribers(["subscribed"]);
    const n = await draft();
    await setCampaignId(env.DB, n.id, 41);
    await env.DB.prepare("UPDATE newsletters SET status = 'failed', failure_reason = 'x' WHERE id = ?").bind(n.id).run();
    const { sendDeps, calls } = deps({ "GET /emailCampaigns/41": { status: 200, body: suspendedCampaign } });
    const failed = await sendNewsletter(env.DB, sendDeps, n.id, 1);
    expect(calls).toHaveLength(1);
    expect(failed).toMatchObject({ status: "failed", failureReason: "Brevo reports campaign 41 as suspended; nothing was sent again" });
  });
});
