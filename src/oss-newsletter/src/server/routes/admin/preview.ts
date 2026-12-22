// Owned by the editor lane. See src/shared/api.ts for the contract.
import { Hono } from "hono";
import type { PreviewRequest } from "../../../shared/api";
import { renderEmail } from "../../email/render";
import type { Env } from "../../env";
import { handleError } from "../../newsletters/http";
import { BadRequestError } from "../../newsletters/store";

// Welcome emails and newsletters render identically; `kind` is checked but changes nothing.
export const previewRoutes = new Hono<{ Bindings: Env }>().onError(handleError).post("/", async (c) => {
  const request = await c.req.json<PreviewRequest>();
  if (request.kind !== "newsletter" && request.kind !== "welcome") throw new BadRequestError("kind must be newsletter or welcome");
  if (typeof request.subject !== "string" || typeof request.previewText !== "string") {
    throw new BadRequestError("subject and previewText must be text");
  }
  return c.html(renderEmail(request).html);
});
