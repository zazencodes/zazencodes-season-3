import { Hono } from "hono";
import type { AddSubscriberRequest, SubscriberList, Subscriber } from "../../../shared/api";
import { deleteContact } from "../../brevo/lists";
import { loadConfig } from "../../config";
import type { Env } from "../../env";
import { address, signup } from "../../subscribers/signup";

const select = `SELECT id,email,status,source,signed_up_at AS signedUpAt,confirmed_at AS confirmedAt,
 unsubscribed_at AS unsubscribedAt,blocked_at AS blockedAt,blocked_reason AS blockedReason,
 (SELECT count(*) FROM welcome_deliveries WHERE subscriber_id=s.id AND status='sent') AS welcomeSent
 FROM subscribers s`;

export const subscriberRoutes = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    const status = c.req.query("status") ?? "";
    const q = c.req.query("q")?.trim().toLowerCase() ?? "";
    const counts: SubscriberList["counts"] = { pending: 0, subscribed: 0, unsubscribed: 0, blocked: 0 };
    if (status && !Object.hasOwn(counts, status)) return c.json({ error: "Invalid status" }, 400);
    const totals = await c.env.DB.prepare("SELECT status,count(*) AS total FROM subscribers GROUP BY status").all<{
      status: Subscriber["status"];
      total: number;
    }>();
    for (const row of totals.results) counts[row.status] = row.total;
    const { results } = await c.env.DB.prepare(
      select + " WHERE (?='' OR status=?) AND instr(lower(email),?) ORDER BY signed_up_at DESC,id DESC",
    )
      .bind(status, status, q)
      .all<Subscriber>();
    return c.json({ counts, subscribers: results } satisfies SubscriberList);
  })
  .post("/", async (c) => {
    const body = await c.req.json<AddSubscriberRequest>().catch(() => null);
    const email = address(body?.email);
    if (!email) return c.json({ error: "Enter a valid email address." }, 400);
    await signup(c.env.DB, { config: loadConfig(c.env), fetch }, email, "admin", new Date());
    const subscriber = await c.env.DB.prepare(select + " WHERE email=?")
      .bind(email)
      .first<Subscriber>();
    return subscriber ? c.json(subscriber) : c.json({ error: "Subscriber removed" }, 404);
  })
  .delete("/:id", async (c) => {
    const id = c.req.param("id");
    const email = await c.env.DB.prepare("SELECT email FROM subscribers WHERE id=?")
      .bind(id)
      .first<string>("email");
    if (!email) return c.json({ error: "Subscriber not found" }, 404);
    const config = loadConfig(c.env);
    try {
      await deleteContact({ config, fetch }, email);
    } catch (error) {
      return c.json({ error: String(error) }, 502);
    }
    await c.env.DB.prepare("DELETE FROM subscribers WHERE id=? AND email=?").bind(id, email).run();
    return c.body(null, 204);
  });
