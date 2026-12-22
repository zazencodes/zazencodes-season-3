import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AuthState, SetupRequest, SignInRequest } from "../shared/api";
import type { Env } from "./env";

const COOKIE = "relink_session";
const ITERATIONS = 100_000;
const MIN_PASSWORD_LENGTH = 12;

const bytesToHex = (bytes: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const hexToBytes = (hex: string) => new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));

async function pbkdf2(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return bytesToHex(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${bytesToHex(salt)}:${await pbkdf2(password, salt)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  const candidate = await pbkdf2(password, hexToBytes(salt));
  return crypto.subtle.timingSafeEqual(new TextEncoder().encode(candidate), new TextEncoder().encode(hash));
}

export async function sha256Hex(value: string): Promise<string> {
  return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function startSession(db: D1Database): Promise<string> {
  const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  await db
    .prepare("INSERT INTO sessions (token_hash, created_at) VALUES (?, ?)")
    .bind(await sha256Hex(token), new Date().toISOString())
    .run();
  return token;
}

async function isSignedIn(db: D1Database, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const row = await db.prepare("SELECT 1 FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).first();
  return row !== null;
}

const ownerHash = (db: D1Database) =>
  db.prepare("SELECT password_hash FROM owner WHERE id = 1").first<string>("password_hash");

// The admin app runs at a local http address, so the cookie is not Secure.
// A browser stays signed in until sign-out: the cookie lasts the 400 days
// browsers allow and is renewed on every signed-in request.
const cookieOptions = { httpOnly: true, sameSite: "Strict", path: "/", maxAge: 400 * 24 * 3600 } as const;

export const authRoutes = new Hono<{ Bindings: Env }>()
  .get("/state", async (c) => {
    const state: AuthState = {
      ownerExists: (await ownerHash(c.env.DB)) !== null,
      signedIn: await isSignedIn(c.env.DB, getCookie(c, COOKIE)),
    };
    return c.json(state);
  })
  .post("/setup", async (c) => {
    const { password } = await c.req.json<SetupRequest>();
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      return c.json({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters` }, 400);
    }
    const inserted = await c.env.DB.prepare(
      "INSERT INTO owner (id, password_hash, created_at) VALUES (1, ?, ?) ON CONFLICT (id) DO NOTHING",
    )
      .bind(await hashPassword(password), new Date().toISOString())
      .run();
    if (inserted.meta.changes === 0) return c.json({ error: "The password is already set" }, 409);
    setCookie(c, COOKIE, await startSession(c.env.DB), cookieOptions);
    return c.body(null, 204);
  })
  .post("/sign-in", async (c) => {
    const { password } = await c.req.json<SignInRequest>();
    const stored = await ownerHash(c.env.DB);
    if (stored === null) return c.json({ error: "Set a password first" }, 409);
    if (typeof password !== "string" || !(await verifyPassword(password, stored))) {
      return c.json({ error: "Wrong password" }, 401);
    }
    setCookie(c, COOKIE, await startSession(c.env.DB), cookieOptions);
    return c.body(null, 204);
  })
  .post("/sign-out", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    deleteCookie(c, COOKIE, { path: "/" });
    return c.body(null, 204);
  });

export const requireSession: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!(await isSignedIn(c.env.DB, token))) return c.json({ error: "Sign in" }, 401);
  setCookie(c, COOKIE, token!, cookieOptions);
  await next();
};
