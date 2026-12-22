import { Hono } from "hono";
import { getBrevoStatus } from "../../brevo/status";
import { loadConfig } from "../../config";
import type { Env } from "../../env";

export const brevoStatusRoutes = new Hono<{ Bindings: Env }>().get("/status", async (c) => {
  const config = loadConfig(c.env);
  try {
    return c.json(await getBrevoStatus(c.env.DB, { config, fetch }, config.brevoListName));
  } catch (error) {
    return c.json({ error: String(error) }, 502);
  }
});
