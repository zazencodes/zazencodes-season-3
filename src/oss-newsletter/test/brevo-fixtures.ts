/**
 * A fetch that answers Brevo requests from fixtures and records every call.
 * Fixtures are recorded Brevo responses in test/fixtures/brevo/*.json.
 */
import type { BrevoDeps } from "../src/server/brevo/client";
import { NEWSLETTER_NAME, type Environment } from "../src/shared/constants";
import data from "./fixtures/brevo/hosted.json";

// A reader can rename the newsletter without re-recording the Brevo fixtures.
export const testLists = {
  ...data.lists,
  lists: [{ ...data.lists.lists[0], name: `${NEWSLETTER_NAME} Test` }],
};

export interface RecordedCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any;
}

export type FixtureRoute = { status: number; body?: unknown };

/** Routes are keyed "METHOD /path" with the /v3 prefix left off, e.g. "POST /smtp/email". */
export function fixtureBrevo(environment: Environment, routes: Record<string, FixtureRoute>) {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.brevo.com") throw new Error(`Unexpected request to ${url.origin}`);
    const path = url.pathname.replace(/^\/v3/, "") + url.search;
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const route = routes[`${method} ${path}`];
    if (!route) throw new Error(`No Brevo fixture for ${method} ${path}`);
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), {
      status: route.status,
      headers: { "content-type": "application/json" },
    });
  };
  const deps: BrevoDeps = { config: { environment, brevoApiKey: "test-brevo-key" }, fetch: fetchImpl };
  return { deps, calls };
}
