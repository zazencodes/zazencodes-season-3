import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";

// Automated tests make no network calls. Code under test receives a fixture
// fetch (test/brevo-fixtures.ts); anything that reaches the real fetch fails.
globalThis.fetch = async (input) => {
  const url = input instanceof Request ? input.url : String(input);
  throw new Error(`Network call blocked in tests: ${url}`);
};

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});
