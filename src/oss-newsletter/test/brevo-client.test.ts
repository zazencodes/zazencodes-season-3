import { describe, expect, it } from "vitest";
import { brevoApi, BrevoError, sendTransactionalEmail } from "../src/server/brevo/client";
import { SENDER } from "../src/shared/constants";
import { fixtureBrevo } from "./brevo-fixtures";
import sandboxResponse from "./fixtures/brevo/smtp-email-sandbox.json";

const email = { to: "reader@example.com", subject: "Confirm your subscription", html: "<p>Hi</p>", tags: ["confirmation"] };

describe("sendTransactionalEmail", () => {
  it("adds the sandbox header in Test", async () => {
    const { deps, calls } = fixtureBrevo("test", { "POST /smtp/email": { status: 201, body: sandboxResponse } });
    await sendTransactionalEmail(deps, email);
    expect(calls[0].body.headers).toEqual({ "X-Sib-Sandbox": "drop" });
    expect(calls[0].headers["api-key"]).toBe("test-brevo-key");
    expect(calls[0].body.sender).toEqual(SENDER);
  });

  it("sends without the sandbox header in Live", async () => {
    const { deps, calls } = fixtureBrevo("live", { "POST /smtp/email": { status: 201, body: sandboxResponse } });
    await sendTransactionalEmail(deps, email);
    expect(calls[0].body.headers).toBeUndefined();
  });

  it("throws Brevo's reason on failure", async () => {
    const { deps } = fixtureBrevo("test", {
      "POST /smtp/email": { status: 400, body: { code: "invalid_parameter", message: "email is not valid" } },
    });
    await expect(sendTransactionalEmail(deps, email)).rejects.toThrow(BrevoError);
  });
});

describe("brevoApi", () => {
  it("refuses transactional email", async () => {
    const { deps } = fixtureBrevo("test", {});
    await expect(brevoApi(deps, "POST", "/smtp/email", {})).rejects.toThrow("sendTransactionalEmail");
  });
});

describe("fetch binding", () => {
  it("calls fetch detached, as the Workers runtime requires", async () => {
    const { deps } = fixtureBrevo("test", { "POST /smtp/email": { status: 201, body: sandboxResponse } });
    const fixture = deps.fetch;
    const strict = function (this: unknown, ...args: Parameters<typeof fetch>) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return fixture(...args);
    } as typeof fetch;
    await sendTransactionalEmail({ ...deps, fetch: strict }, email);
  });
});

describe("network guard", () => {
  it("fails a test that reaches the real network", async () => {
    await expect(fetch("https://api.brevo.com/v3/account")).rejects.toThrow("Network call blocked");
  });
});
