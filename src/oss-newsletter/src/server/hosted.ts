/**
 * The hosted worker at PUBLIC_BASE_URL: the sign-up page, confirmation links,
 * images, and the scheduler.
 * It serves no admin routes.
 */
import { Hono } from "hono";
import type { Env } from "./env";
import { publicRoutes } from "./routes/public";
import { runScheduler } from "./scheduler";

export const hostedApp = new Hono<{ Bindings: Env }>().route("/", publicRoutes);

export default {
  fetch: hostedApp.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduler(env, new Date()));
  },
} satisfies ExportedHandler<Env>;
