import { SENDER } from "../../shared/constants";
import type { Config } from "../config";

const BASE_URL = "https://api.brevo.com/v3";
const TRANSACTIONAL_PATH = "/smtp/email";

export interface BrevoDeps {
  config: Pick<Config, "environment" | "brevoApiKey">;
  fetch: typeof fetch;
}

export class BrevoError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(`Brevo ${status}${code ? ` ${code}` : ""}: ${message}`);
  }
}

async function request<T>(deps: BrevoDeps, method: string, path: string, body?: unknown): Promise<T> {
  // Called detached: the Workers runtime rejects fetch invoked as a method of another object.
  const send = deps.fetch;
  const response = await send(`${BASE_URL}${path}`, {
    method,
    headers: {
      "api-key": deps.config.brevoApiKey,
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const parsed = text === "" ? null : JSON.parse(text);
  if (!response.ok) {
    throw new BrevoError(response.status, parsed?.code ?? null, parsed?.message ?? text);
  }
  return parsed as T;
}

export interface TransactionalEmail {
  to: string;
  subject: string;
  html: string;
  tags: string[];
}

/**
 * The one function that sends transactional email through Brevo. In Test it
 * adds the sandbox header, so Brevo validates the request and delivers nothing.
 */
export async function sendTransactionalEmail(
  deps: BrevoDeps,
  email: TransactionalEmail,
): Promise<{ messageId: string }> {
  return request(deps, "POST", TRANSACTIONAL_PATH, {
    sender: SENDER,
    to: [{ email: email.to }],
    subject: email.subject,
    htmlContent: email.html,
    tags: email.tags,
    ...(deps.config.environment === "test" ? { headers: { "X-Sib-Sandbox": "drop" } } : {}),
  });
}

/** Every other Brevo call: contacts, lists, campaigns, blocklists, senders, domains. */
export async function brevoApi<T>(deps: BrevoDeps, method: string, path: string, body?: unknown): Promise<T> {
  if (path.startsWith(TRANSACTIONAL_PATH)) {
    throw new Error("Transactional email goes through sendTransactionalEmail");
  }
  return request(deps, method, path, body);
}
