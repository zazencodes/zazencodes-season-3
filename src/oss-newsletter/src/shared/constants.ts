/*
 * Your newsletter. Edit these before you deploy: they are compiled into the
 * hosted worker, the admin worker and the admin app.
 */
export const NEWSLETTER_NAME = "Example Weekly";
export const TAGLINE = "Notes on building software, once a week";

/** Shown under the sign-up form, above the Subscribe button's consent line. */
export const SIGNUP_PROMISE = "Three welcome emails in your first week, then the newsletter.";

/** Must be a sender verified in Brevo, on a domain authenticated in Brevo. */
export const SENDER = { name: "Sam", email: "sam@example.com" } as const;

/** The postal address in every email footer. Anti-spam law and Brevo require one. */
export const FOOTER_ADDRESS_LINES = ["Example Publishing Ltd.", "123 Example Street", "Springfield", "Country"] as const;

/**
 * Images live in the hosted R2 bucket and are always served from the hosted
 * address, in both environments, because Test sends are delivered for real.
 * Use the same host as PUBLIC_BASE_URL in wrangler.jsonc.
 */
export const IMAGE_BASE_URL = "https://newsletter.example.com/images";

export const ENVIRONMENTS = ["test", "live"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** The Brevo list each environment's Subscribed people are mirrored to. The app creates it on first use. */
export const BREVO_LIST_NAME: Record<Environment, string> = {
  test: `${NEWSLETTER_NAME} Test`,
  live: `${NEWSLETTER_NAME} Live`,
};

export const CONFIRMATIONS_PER_24H = 3;
