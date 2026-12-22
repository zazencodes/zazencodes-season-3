import { Hono } from "hono";
import type { MailLogEntry } from "../../../shared/api";
import type { Env } from "../../env";

export const mailLogRoutes = new Hono<{ Bindings: Env }>()
  .get("/", async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT id,recipient,type,subject,sent_at AS sentAt,result,error
 FROM mail_log ORDER BY sent_at DESC,id DESC`,
    ).all<MailLogEntry>();
    return c.json(results);
  })
  .get("/:id/html", async (c) => {
    const html = await c.env.DB.prepare("SELECT html FROM mail_log WHERE id=?")
      .bind(c.req.param("id"))
      .first<string>("html");
    if (html === null) return c.json({ error: "Mail log entry not found" }, 404);
    c.header("Cache-Control", "no-store");
    return c.html(html);
  });
