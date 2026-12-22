// Owned by the editor lane. See src/shared/api.ts for the contract.
import { Hono } from "hono";
import type { Env } from "../../env";
import { handleError } from "../../newsletters/http";
import { storeImage } from "../../newsletters/images";
import { BadRequestError } from "../../newsletters/store";

export const imageRoutes = new Hono<{ Bindings: Env }>().onError(handleError).post("/", async (c) => {
  const file = (await c.req.formData()).get("file");
  if (!(file instanceof File)) throw new BadRequestError("Upload the image as the form field 'file'");
  return c.json(await storeImage(c.env.DB, c.env.IMAGES, await file.arrayBuffer(), new Date()));
});
