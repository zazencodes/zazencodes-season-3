import { describe, expect, it } from "vitest";
import {
  alreadyConfirmedPage,
  checkInboxPage,
  linkReplacedPage,
  signupPage,
  subscribedPage,
} from "../src/server/pages";
import { escapeHtml } from "../src/server/email/document";
import { NEWSLETTER_NAME, SENDER, SIGNUP_PROMISE, TAGLINE } from "../src/shared/constants";

// Public pages also encode apostrophes in the newsletter copy.
const pageText = (value: string) => escapeHtml(value).replace(/'/g, "&#39;");

describe("public pages", () => {
  it("renders the sign-up page with required copy, form fields, and Turnstile only", () => {
    const html = signupPage({ turnstileSiteKey: "site-key-123" });
    expect(html).toContain(pageText(NEWSLETTER_NAME));
    expect(html).toContain(pageText(TAGLINE));
    expect(html).toContain(pageText(SIGNUP_PROMISE));
    expect(html).toContain(`From ${pageText(SENDER.name)}. Unsubscribe any time.`);
    expect(html).toContain('<form method="post" action="/">');
    expect(html).toContain('name="email"');
    expect(html).toContain('data-sitekey="site-key-123"');
    expect(html).toContain('src="https://challenges.cloudflare.com/turnstile/v0/api.js"');
    expect(html).toContain(">Subscribe</button>");

    // No external stylesheets or other external scripts/images.
    const externalUrls = [...html.matchAll(/https?:\/\/[^"'\s)]+/g)].map((m) => m[0]);
    expect(externalUrls).toEqual([
      "http://www.w3.org/2000/svg",
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
    ]);
  });

  it("escapes error and email inputs on the sign-up page", () => {
    const html = signupPage({
      turnstileSiteKey: 'key"quote',
      email: 'a"b@example.com',
      error: "<script>alert(1)</script>",
    });
    expect(html).toContain('value="a&quot;b@example.com"');
    expect(html).toContain('role="alert">&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("renders all confirmation and status pages with exact spec copy", () => {
    expect(checkInboxPage()).toContain("Check your inbox to confirm");
    expect(subscribedPage()).toContain("You&#39;re subscribed");
    expect(subscribedPage()).toContain("Your first welcome email is on its way.");
    expect(alreadyConfirmedPage()).toContain("Already confirmed");

    const replaced = linkReplacedPage();
    expect(replaced).toContain("This link was replaced");
    expect(replaced).toContain('href="/"');
  });
});
