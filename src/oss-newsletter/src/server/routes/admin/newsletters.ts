// Owned by the editor lane. See src/shared/api.ts for the contract.
import { Hono } from "hono";
import type { NewsletterUpdate, SendRequest } from "../../../shared/api";
import type { Env } from "../../env";
import { sendCheck, sendNewsletter, sendTestEmail } from "../../newsletters/campaigns";
import { brevoDeps, handleError, parseId, sendDeps } from "../../newsletters/http";
import {
  BadRequestError,
  createNewsletter,
  deleteDraft,
  duplicateNewsletter,
  EMPTY_DOCUMENT,
  getNewsletter,
  listNewsletters,
  publicNewsletter,
  updateDraft,
} from "../../newsletters/store";

export const newsletterRoutes = new Hono<{ Bindings: Env }>()
  .onError(handleError)
  .get("/", async (c) => c.json((await listNewsletters(c.env.DB)).map(publicNewsletter)))
  .post("/", async (c) =>
    c.json(publicNewsletter(await createNewsletter(c.env.DB, new Date(), { subject: "", previewText: "", body: EMPTY_DOCUMENT }))),
  )
  .get("/:id", async (c) => c.json(publicNewsletter(await getNewsletter(c.env.DB, parseId(c.req.param("id"))))))
  .patch("/:id", async (c) => {
    const update = await c.req.json<NewsletterUpdate>();
    return c.json(publicNewsletter(await updateDraft(c.env.DB, parseId(c.req.param("id")), update, new Date())));
  })
  .delete("/:id", async (c) => {
    await deleteDraft(c.env.DB, parseId(c.req.param("id")));
    return c.body(null, 204);
  })
  .post("/:id/duplicate", async (c) =>
    c.json(publicNewsletter(await duplicateNewsletter(c.env.DB, parseId(c.req.param("id")), new Date()))),
  )
  .get("/:id/send-check", async (c) => c.json(await sendCheck(c.env.DB, sendDeps(c.env), parseId(c.req.param("id")))))
  .post("/:id/send-test", async (c) => {
    const n = await getNewsletter(c.env.DB, parseId(c.req.param("id")));
    await sendTestEmail(brevoDeps(c.env), `Newsletter ${n.id}: ${n.subject}`, n);
    return c.body(null, 204);
  })
  .post("/:id/send", async (c) => {
    const { recipientCount } = await c.req.json<SendRequest>();
    if (!Number.isInteger(recipientCount)) throw new BadRequestError("recipientCount must be a whole number");
    const id = parseId(c.req.param("id"));
    return c.json(publicNewsletter(await sendNewsletter(c.env.DB, sendDeps(c.env), id, recipientCount)));
  });
