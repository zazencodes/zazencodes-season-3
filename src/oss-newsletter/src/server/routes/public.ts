import { Hono } from "hono";
import type { Env } from "../env";
import { loadConfig, loadTurnstileKeys } from "../config";
import { signupPage, checkInboxPage, subscribedPage, alreadyConfirmedPage, linkReplacedPage } from "../pages";
import { address, confirm, signup } from "../subscribers/signup";

async function verify(request: typeof fetch, secret: string, response: string) {
  if (!response) return false;
  const result = await request("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response }),
  });
  if (!result.ok) throw new Error(`Turnstile returned ${result.status}`);
  return (await result.json<{ success: boolean }>()).success === true;
}

export const publicRoutes = new Hono<{ Bindings: Env }>()
  .get("/", (c) => c.html(signupPage({ turnstileSiteKey: loadTurnstileKeys(c.env).siteKey })))
  .post("/", async (c) => {
    const { siteKey, secretKey } = loadTurnstileKeys(c.env);
    const body = await c.req.parseBody();
    const raw = typeof body.email === "string" ? body.email : "";
    const email = address(raw);
    const token = body["cf-turnstile-response"];
    const valid = await verify(fetch, secretKey, typeof token === "string" ? token : "");
    if (!email || !valid)
      return c.html(
        signupPage({
          turnstileSiteKey: siteKey,
          email: raw,
          error: !email ? "Enter a valid email address." : "Verification failed. Please try again.",
        }),
        400,
      );
    await signup(c.env.DB, { config: loadConfig(c.env), fetch }, email, "signup", new Date());
    return c.html(checkInboxPage());
  })
  .get("/confirm", async (c) => {
    const result = await confirm(
      c.env.DB,
      { config: loadConfig(c.env), fetch },
      c.req.query("token") ?? "",
      new Date(),
    );
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cache-Control", "no-store");
    return c.html(
      result === "confirmed" ? subscribedPage() : result === "used" ? alreadyConfirmedPage() : linkReplacedPage(),
    );
  })
  .get("/images/:key", async (c) => {
    const image = await c.env.IMAGES.get(c.req.param("key"));
    if (!image) return c.notFound();
    const headers = new Headers({
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    image.writeHttpMetadata(headers);
    return new Response(image.body, { headers });
  });
