/** Shared pieces for the editor lane's admin routes. */
import type { Context } from "hono";
import type { ApiError } from "../../shared/api";
import { getBrevoStatus } from "../brevo/status";
import { syncFromBrevo } from "../brevo/sync";
import { ensureBrevoList } from "../brevo/lists";
import { type BrevoDeps, BrevoError } from "../brevo/client";
import { loadConfig } from "../config";
import { InvalidDocumentError } from "../email/document";
import type { Env } from "../env";
import type { SendDeps } from "./campaigns";
import { InvalidImageError } from "./images";
import { BadRequestError, ConflictError, NotFoundError } from "./store";

export function brevoDeps(env: Env): BrevoDeps {
  return { config: loadConfig(env), fetch: (input, init) => fetch(input, init) };
}

export function sendDeps(env: Env): SendDeps {
  return {
    brevo: brevoDeps(env),
    listName: loadConfig(env).brevoListName,
    getBrevoStatus,
    syncFromBrevo,
    ensureBrevoList,
    now: () => new Date(),
  };
}

/** Maps the editor lane's errors to API errors. Anything else is a 500 carrying its message. */
export function handleError(error: Error, c: Context): Response {
  const body = (message: string): ApiError => ({ error: message });
  if (error instanceof NotFoundError) return c.json(body(error.message), 404);
  if (error instanceof ConflictError) return c.json(body(error.message), 409);
  if (error instanceof InvalidDocumentError || error instanceof InvalidImageError || error instanceof BadRequestError || error instanceof SyntaxError) {
    return c.json(body(error.message), 400);
  }
  if (error instanceof BrevoError) return c.json(body(error.message), 502);
  console.error(error);
  return c.json(body(error.message), 500);
}

export function parseId(value: string): number {
  if (!/^\d+$/.test(value)) throw new NotFoundError(`Newsletter ${value} not found`);
  return Number(value);
}
