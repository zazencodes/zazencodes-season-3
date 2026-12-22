// Owned by the editor lane. See src/shared/api.ts for the contract.
import { Hono } from "hono";
import type { WelcomeUpdate } from "../../../shared/api";
import type { Env } from "../../env";
import { sendTestEmail } from "../../newsletters/campaigns";
import { brevoDeps, handleError } from "../../newsletters/http";
import { getWelcomeEmail, listWelcomeEmails, parsePosition, updateWelcomeEmail } from "../../newsletters/store";

export const welcomeRoutes = new Hono<{ Bindings: Env }>()
  .onError(handleError)
  .get("/", async (c) => c.json(await listWelcomeEmails(c.env.DB)))
  .patch("/:position", async (c) => {
    const update = await c.req.json<WelcomeUpdate>();
    return c.json(await updateWelcomeEmail(c.env.DB, parsePosition(c.req.param("position")), update, new Date()));
  })
  .post("/:position/send-test", async (c) => {
    const email = await getWelcomeEmail(c.env.DB, parsePosition(c.req.param("position")));
    await sendTestEmail(brevoDeps(c.env), `Welcome email ${email.position}: ${email.subject}`, email);
    return c.body(null, 204);
  });
