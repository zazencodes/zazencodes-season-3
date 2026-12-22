/**
 * The admin worker. Runs only on the owner's computer (never deployed): serves the
 * app from dist/app and the admin API under /api. Its D1 and R2 bindings point
 * at the local Test database or, in Live, at the hosted database.
 */
import { Hono } from "hono";
import type { AppInfo } from "../shared/api";
import { authRoutes, requireSession } from "./auth";
import { loadConfig } from "./config";
import type { Env } from "./env";
import { brevoStatusRoutes } from "./routes/admin/brevo";
import { imageRoutes } from "./routes/admin/images";
import { mailLogRoutes } from "./routes/admin/mail-log";
import { newsletterRoutes } from "./routes/admin/newsletters";
import { previewRoutes } from "./routes/admin/preview";
import { subscriberRoutes } from "./routes/admin/subscribers";
import { welcomeRoutes } from "./routes/admin/welcome";

const api = new Hono<{ Bindings: Env }>()
  .route("/auth", authRoutes)
  .use("*", requireSession)
  .get("/app", (c) => {
    const config = loadConfig(c.env);
    const info: AppInfo = {
      environment: config.environment,
      listName: config.brevoListName,
      publicBaseUrl: config.publicBaseUrl,
    };
    return c.json(info);
  })
  .route("/subscribers", subscriberRoutes)
  .route("/mail-log", mailLogRoutes)
  .route("/brevo", brevoStatusRoutes)
  .route("/newsletters", newsletterRoutes)
  .route("/welcome", welcomeRoutes)
  .route("/images", imageRoutes)
  .route("/preview", previewRoutes);

export const adminApp = new Hono<{ Bindings: Env }>().route("/api", api);

export default adminApp;
