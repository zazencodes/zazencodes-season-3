import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { NEWSLETTER_NAME } from "../src/shared/constants";
import { adminApp } from "../src/server/admin";

const post = (path: string, body: unknown, cookie?: string) =>
  adminApp.request(
    path,
    { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) },
    env,
  );

const sessionCookie = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];

describe("auth", () => {
  it("sets a password once, signs in, and guards every admin route", async () => {
    expect((await adminApp.request("/api/app", {}, env)).status).toBe(401);
    expect((await post("/api/auth/sign-in", { password: "correct horse battery" })).status).toBe(409);

    const setup = await post("/api/auth/setup", { password: "correct horse battery" });
    expect(setup.status).toBe(204);
    expect((await post("/api/auth/setup", { password: "another password!" })).status).toBe(409);

    const cookie = sessionCookie(setup);
    const app = await adminApp.request("/api/app", { headers: { cookie } }, env);
    expect(app.status).toBe(200);
    expect(await app.json()).toEqual({ environment: "test", listName: `${NEWSLETTER_NAME} Test`, publicBaseUrl: env.PUBLIC_BASE_URL });

    expect((await post("/api/auth/sign-in", { password: "wrong password!!" })).status).toBe(401);
    const signIn = await post("/api/auth/sign-in", { password: "correct horse battery" });
    expect(signIn.status).toBe(204);

    await post("/api/auth/sign-out", {}, cookie);
    expect((await adminApp.request("/api/app", { headers: { cookie } }, env)).status).toBe(401);
    expect((await adminApp.request("/api/app", { headers: { cookie: sessionCookie(signIn) } }, env)).status).toBe(200);
  });
});
