import { env } from "cloudflare:test";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { hostedApp } from "../src/server/hosted";
import { subscriberRoutes } from "../src/server/routes/admin/subscribers";
import { mailLogRoutes } from "../src/server/routes/admin/mail-log";
import { runScheduler } from "../src/server/scheduler";
import { alreadyConfirmedPage, checkInboxPage, linkReplacedPage, subscribedPage } from "../src/server/pages";
import { fixtureBrevo, testLists, type FixtureRoute } from "./brevo-fixtures";
import data from "./fixtures/brevo/hosted.json";
import sandbox from "./fixtures/brevo/smtp-email-sandbox.json";

const db = env.DB;
const start = new Date("2026-12-15T12:00:00Z");
const day = 86400000;
const at = (days: number) => new Date(+start + days * day);
const email = "reader@example.com";
const send = { status: 201, body: sandbox };
function setup() {
  const routes: Record<string, FixtureRoute> = {
    "POST /smtp/email": send,
    "GET /contacts/lists?limit=50&offset=0": { status: 200, body: testLists },
    "POST /contacts": { status: 201, body: { id: 12 } },
    "DELETE /contacts/reader%40example.com": { status: 204 },
    "PUT /contacts/reader%40example.com": { status: 204 },
    "GET /contacts/reader%40example.com/campaignStats": { status: 200, body: {} },
  };
  const { deps, calls } = fixtureBrevo("test", routes);
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    if (String(input) === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      const body = new URLSearchParams(String(init.body));
      expect(body.get("secret")).toBe(env.TURNSTILE_SECRET_KEY);
      return Response.json({ success: body.get("response") === "pass" });
    }
    return deps.fetch(input, init);
  });
  function tick(from: Date, now: Date, contacts: unknown = data.empty, blocked: unknown = data.empty) {
    routes[`GET /contacts?modifiedSince=${encodeURIComponent(from.toISOString())}&limit=100&offset=0`] = {
      status: 200,
      body: contacts,
    };
    routes[
      `GET /smtp/blockedContacts?startDate=${from.toISOString().slice(0, 10)}&endDate=${now.toISOString().slice(0, 10)}&limit=100&offset=0`
    ] = { status: 200, body: blocked };
    return runScheduler(env, now, deps.fetch);
  }
  return { routes, calls, tick, mails: () => calls.filter((c) => c.path === "/smtp/email").map((c) => c.body) };
}

beforeEach(async () => {
  await db.batch(["subscribers", "mail_log", "sync_state"].map((table) => db.prepare("DELETE FROM " + table)));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  for (let i = 1; i <= 3; i++)
    await db
      .prepare(`INSERT OR REPLACE INTO welcome_emails VALUES(?,?,?, ?,?,?)`)
      .bind(
        i,
        "Guide " + i,
        "Preview",
        JSON.stringify({
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
        }),
        i === 1 ? 0 : 3,
        start.toISOString(),
      )
      .run();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const get = async (path: string) => (await hostedApp.request(path, {}, env)).text();
const post = async (value = email, token = "pass") =>
  (
    await hostedApp.request(
      "/",
      { method: "POST", body: new URLSearchParams({ email: value, "cf-turnstile-response": token }) },
      env,
    )
  ).text();

function link(html: string) {
  const url = new URL(html.match(/<a href="([^"]+)"/)![1]);
  expect(url.origin).toBe(env.PUBLIC_BASE_URL);
  expect(url.pathname).toBe("/confirm");
  expect(url.searchParams.get("token")).toMatch(/^[a-f0-9-]+$/);
  return url.href;
}

const confirmLatest = async () =>
  get(
    link(
      (await db
        .prepare("SELECT html FROM mail_log WHERE type='confirmation' ORDER BY id DESC")
        .first<string>("html"))!,
    ),
  );

it("checks Turnstile and addresses before recording anything", async () => {
  setup();
  expect(await get("/")).toContain(env.TURNSTILE_SITE_KEY);
  expect(await post("bad@")).toContain("Enter a valid email address.");
  expect(await post(email, "fail")).toContain("Verification failed.");
  expect(await db.prepare("SELECT count(*) AS n FROM subscribers").first("n")).toBe(0);
});

it("limits concurrent requests per normalized address and replaces only on a fresh send", async () => {
  const { mails } = setup();
  expect(await post(" Reader@example.com ")).toBe(checkInboxPage());
  const first = link(mails()[0].htmlContent);
  expect(await Promise.all([post(), post(), post()])).toEqual(Array(3).fill(checkInboxPage()));
  expect(mails()).toHaveLength(3);
  expect(await get(first)).toBe(linkReplacedPage());
  vi.setSystemTime(at(1));
  await post();
  expect(mails()).toHaveLength(4);
  const latest = link(mails()[3].htmlContent);
  expect(await get(latest)).toBe(subscribedPage());
  expect(await get(latest)).toBe(alreadyConfirmedPage());
  expect(await post()).toBe(checkInboxPage());
  expect(mails()).toHaveLength(5);
});

it("sends each guide once at actual three-day gaps, even with late and concurrent runs", async () => {
  const { mails, tick, calls } = setup();
  await post();
  expect(await confirmLatest()).toBe(subscribedPage());
  expect(mails()).toHaveLength(2);
  expect(calls.find((c) => c.path === "/contacts")?.body.listIds).toEqual([4]);
  await tick(start, at(2));
  expect(mails()).toHaveLength(2);
  await Promise.all([tick(at(2), at(4)), tick(at(2), at(4))]);
  await tick(at(4), at(6));
  expect(mails()).toHaveLength(3);
  await tick(at(6), at(7));
  expect(mails().map((m) => m.tags[0])).toEqual(["confirmation", "welcome_1", "welcome_2", "welcome_3"]);
  for (const mail of mails()) expect(mail.headers).toEqual({ "X-Sib-Sandbox": "drop" });
  expect(await db.prepare("SELECT sent_at FROM welcome_deliveries ORDER BY position").raw()).toEqual(
    [0, 4, 7].map((d) => [at(d).toISOString()]),
  );
});

it("records failures and retries the same guide after 15 minutes", async () => {
  const { mails, tick, routes } = setup();
  await post();
  routes["POST /smtp/email"] = { status: 429, body: { message: "slow down" } };
  await confirmLatest();
  expect(await db.prepare("SELECT error FROM mail_log WHERE result='failed'").first("error")).toContain(
    "slow down",
  );
  routes["POST /smtp/email"] = send;
  const early = new Date(+start + 14 * 60000);
  await tick(start, early);
  expect(mails()).toHaveLength(2);
  await tick(early, new Date(+start + 15 * 60000));
  expect(mails()[2].tags).toEqual(["welcome_1"]);
});

it("syncs a campaign unsubscribe before sending and never restarts a cancelled sequence", async () => {
  const { mails, tick } = setup();
  await post();
  await confirmLatest();
  await tick(start, at(3), data.changed);
  expect(await db.prepare("SELECT status FROM welcome_deliveries WHERE position=2").first("status")).toBe(
    "cancelled",
  );
  vi.setSystemTime(at(4));
  expect(await post()).toBe(checkInboxPage());
  expect(await confirmLatest()).toBe(subscribedPage());
  await tick(at(3), at(8));
  expect(mails()).toHaveLength(3);
  await db.prepare("UPDATE subscribers SET status='blocked'").run();
  expect(await post()).toBe(checkInboxPage());
  expect(mails()).toHaveLength(3);
});

it("adds through admin, shows exact HTML, filters and removes from both stores", async () => {
  const { mails, calls } = setup();
  const add = await subscriberRoutes.request("/", { method: "POST", body: JSON.stringify({ email }) }, env);
  expect(await add.json()).toMatchObject({ email, status: "pending", source: "admin", welcomeSent: 0 });
  const [entry] = await (await mailLogRoutes.request("/", {}, env)).json<{ id: number }[]>();
  const html = await (await mailLogRoutes.request("/" + entry.id + "/html", {}, env)).text();
  expect(html).toBe(mails()[0].htmlContent);
  await get(link(html));
  const list = await subscriberRoutes.request("/?q=READER&status=subscribed", {}, env);
  expect(await list.json()).toMatchObject({ counts: { subscribed: 1 }, subscribers: [{ email, welcomeSent: 1 }] });
  const id = await db.prepare("SELECT id FROM subscribers").first("id");
  expect((await subscriberRoutes.request("/" + id, { method: "DELETE" }, env)).status).toBe(204);
  expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/contacts/reader%40example.com" });
  for (const table of ["subscribers", "welcome_deliveries", "confirmation_tokens"])
    expect(await db.prepare("SELECT * FROM " + table).first()).toBeNull();
});

it("serves cached images with the uploaded type", async () => {
  await env.IMAGES.put("abc", "bytes", { httpMetadata: { contentType: "image/png" } });
  const image = await hostedApp.request("/images/abc", {}, env);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(image.headers.get("cache-control")).toContain("immutable");
  expect(new TextDecoder().decode(await image.arrayBuffer())).toBe("bytes");
});

const blockPath = "/smtp/blockedContacts/reader%40example.com";

async function optedOut() {
  const fixture = setup();
  await post();
  await confirmLatest();
  await fixture.tick(start, at(1), data.empty, { contacts: [{ ...data.blocked.contacts[0], email }], count: 1 });
  vi.setSystemTime(at(2));
  fixture.calls.length = 0;
  return fixture;
}

it.each([204, 404])("lifts the block before reconfirmation mail (Brevo %i)", async (status) => {
  const { routes, calls } = await optedOut();
  routes["DELETE " + blockPath] = { status };
  await post();
  expect(calls.map((c) => [c.method, c.path])).toEqual([
    ["DELETE", blockPath],
    ["POST", "/smtp/email"],
  ]);
  const state = db.prepare("SELECT status,transactional_opt_out FROM subscribers");
  expect(await state.first()).toEqual({ status: "unsubscribed", transactional_opt_out: 1 });
  expect(await confirmLatest()).toBe(subscribedPage());
  expect(await state.first()).toEqual({ status: "subscribed", transactional_opt_out: 0 });
  expect(calls.filter((c) => c.path === blockPath)).toHaveLength(1);
});

it("leaves Brevo untouched for a rate-limited re-signup", async () => {
  const { routes, calls } = await optedOut();
  routes["DELETE " + blockPath] = { status: 204 };
  for (let i = 0; i < 3; i++) await post();
  expect(calls).toHaveLength(6);
  expect(await post()).toBe(checkInboxPage());
  expect(calls).toHaveLength(6);
});

it("logs the lift failure for admin Add and skips the send", async () => {
  const { routes, calls } = await optedOut();
  routes["DELETE " + blockPath] = { status: 503, body: { message: "unavailable" } };
  await subscriberRoutes.request("/", { method: "POST", body: JSON.stringify({ email }) }, env);
  expect(calls.map((c) => c.path)).toEqual([blockPath]);
  expect(await db.prepare("SELECT type,result,error FROM mail_log ORDER BY id DESC LIMIT 1").first()).toEqual({
    type: "confirmation",
    result: "failed",
    error: expect.stringContaining("unavailable"),
  });
});

it("keeps a failed list removal pending and retries before advancing sync", async () => {
  const { routes, tick } = setup();
  await post();
  await confirmLatest();
  routes["PUT /contacts/reader%40example.com"] = { status: 503, body: { message: "unavailable" } };
  await expect(tick(start, at(1), data.changed)).rejects.toThrow("unavailable");
  expect(await db.prepare("SELECT value FROM sync_state WHERE key='brevo_since'").first()).toBeNull();
  routes["PUT /contacts/reader%40example.com"] = { status: 204 };
  await tick(start, at(2), data.changed);
  expect(await db.prepare("SELECT mirror_pending,status FROM subscribers").first()).toEqual({
    mirror_pending: 0,
    status: "unsubscribed",
  });
});

it("returns the provider error and preserves the subscriber for a removal retry", async () => {
  const { routes } = setup();
  await post();
  const id = await db.prepare("SELECT id FROM subscribers").first("id");
  routes["DELETE /contacts/reader%40example.com"] = { status: 503, body: { message: "unavailable" } };
  const result = await subscriberRoutes.request("/" + id, { method: "DELETE" }, env);
  expect(result.status).toBe(502);
  expect(await result.json()).toEqual({ error: expect.stringContaining("unavailable") });
  expect(await db.prepare("SELECT email FROM subscribers").first("email")).toBe(email);
});
