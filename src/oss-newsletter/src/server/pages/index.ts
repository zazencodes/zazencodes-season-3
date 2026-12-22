/**
 * The public pages served by the hosted worker.
 *
 * The sign-up form posts `email` and `cf-turnstile-response` to POST /.
 */
import { NEWSLETTER_NAME, SENDER, SIGNUP_PROMISE, TAGLINE } from "../../shared/constants";

const escape = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const NOISE_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.055'/%3E%3C/svg%3E";

const STYLES = `
:root {
  color-scheme: dark;
  --bg: #0B0F14;
  --bg-2: #111827;
  --surface: #1A232E;
  --purple: #7C3AED;
  --soft-purple: #B18CFF;
  --pink: #FF2E88;
  --orange: #FF7A00;
  --cyan: #06D6E8;
  --text: #E5E7EB;
  --muted: #9CA3AF;
  --border: rgba(255, 255, 255, 0.09);
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: var(--bg);
  color: var(--text);
  font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
body {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100svh;
  padding: 24px 16px;
  overflow-x: hidden;
  background-image:
    radial-gradient(640px 420px at 18% 12%, rgba(124, 58, 237, 0.22), transparent 65%),
    radial-gradient(520px 360px at 84% 18%, rgba(255, 46, 136, 0.14), transparent 65%),
    radial-gradient(560px 340px at 50% 96%, rgba(255, 122, 0, 0.08), transparent 70%),
    linear-gradient(180deg, var(--bg) 0%, var(--bg-2) 100%);
}
body::before {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  background-image: url("${NOISE_SVG}");
  background-repeat: repeat;
  opacity: 0.9;
}
main {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 440px;
}
.card {
  position: relative;
  overflow: hidden;
  background: rgba(26, 35, 46, 0.88);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 36px 28px 32px;
  box-shadow:
    0 24px 64px rgba(0, 0, 0, 0.55),
    0 0 0 1px rgba(124, 58, 237, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(12px);
}
.card::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, var(--purple) 0%, var(--pink) 60%, var(--orange) 100%);
}
.brand {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: #FFFFFF;
}
.tagline {
  margin: 10px 0 0;
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--pink);
}
.promise {
  margin: 20px 0 0;
  font-size: 0.98rem;
  line-height: 1.55;
  color: var(--text);
}
.divider {
  height: 1px;
  margin: 24px 0;
  background: linear-gradient(90deg, rgba(177, 140, 255, 0.25), rgba(255, 255, 255, 0.06) 70%, transparent);
}
form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
label {
  display: block;
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--muted);
  margin-bottom: 6px;
}
input[type="email"] {
  width: 100%;
  height: 46px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(11, 15, 20, 0.82);
  color: var(--text);
  font-family: inherit;
  font-size: 1rem;
  outline: none;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
input[type="email"]::placeholder {
  color: #6B7280;
}
input[type="email"]:focus {
  border-color: var(--soft-purple);
  box-shadow: 0 0 0 3px rgba(124, 58, 237, 0.28);
}
.error {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid rgba(255, 46, 136, 0.45);
  background: rgba(255, 46, 136, 0.12);
  color: #FFC1DC;
  font-size: 0.86rem;
  line-height: 1.45;
}
.turnstile-wrap {
  display: flex;
  justify-content: flex-start;
  min-height: 65px;
  overflow-x: auto;
}
button[type="submit"] {
  width: 100%;
  height: 46px;
  border: 0;
  border-radius: 9px;
  background: var(--soft-purple);
  color: var(--bg);
  font-family: inherit;
  font-size: 0.95rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  cursor: pointer;
  transition: transform 120ms ease, background-color 140ms ease, box-shadow 140ms ease;
  box-shadow: 0 8px 24px rgba(124, 58, 237, 0.32);
}
button[type="submit"]:hover {
  background: #C4A7FF;
  box-shadow: 0 10px 28px rgba(124, 58, 237, 0.42);
}
button[type="submit"]:active {
  transform: translateY(1px);
}
button[type="submit"]:focus-visible {
  outline: 2px solid var(--cyan);
  outline-offset: 2px;
}
.consent {
  margin: 18px 0 0;
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--muted);
  text-align: center;
}
.eyebrow {
  margin: 0 0 14px;
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--soft-purple);
}
.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 11px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  margin-bottom: 18px;
}
.status-badge.purple {
  background: rgba(124, 58, 237, 0.18);
  border: 1px solid rgba(177, 140, 255, 0.35);
  color: var(--soft-purple);
}
.status-badge.cyan {
  background: rgba(6, 214, 232, 0.12);
  border: 1px solid rgba(6, 214, 232, 0.35);
  color: var(--cyan);
}
.status-badge.orange {
  background: rgba(255, 122, 0, 0.14);
  border: 1px solid rgba(255, 122, 0, 0.38);
  color: #FFB366;
}
.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: currentColor;
  box-shadow: 0 0 10px currentColor;
}
.status-title {
  margin: 0;
  font-size: 1.45rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.25;
  color: #FFFFFF;
}
.status-copy {
  margin: 12px 0 0;
  font-size: 0.96rem;
  line-height: 1.6;
  color: var(--muted);
}
a {
  color: var(--cyan);
  text-decoration: underline;
  text-underline-offset: 3px;
}
a:hover {
  color: #67EAFF;
}
.cta-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 22px;
  height: 42px;
  padding: 0 18px;
  border-radius: 9px;
  background: var(--soft-purple);
  color: var(--bg);
  font-size: 0.9rem;
  font-weight: 600;
  text-decoration: none;
  box-shadow: 0 8px 24px rgba(124, 58, 237, 0.28);
}
.cta-link:hover {
  background: #C4A7FF;
  color: var(--bg);
}
.foot-mark {
  margin-top: 20px;
  text-align: center;
  font-size: 0.75rem;
  color: #6B7280;
}
@media (max-width: 480px) {
  .card {
    padding: 28px 20px 24px;
  }
  .brand {
    font-size: 1.35rem;
  }
  .status-title {
    font-size: 1.3rem;
  }
}
`;

const page = (title: string, body: string, scripts = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>${STYLES}</style></head><body><main>${body}<p class="foot-mark">${escape(NEWSLETTER_NAME)}</p></main>${scripts}</body></html>`;

export interface SignupPageInput {
  turnstileSiteKey: string;
  /** Inline error for an invalid address or a failed Turnstile check. */
  error?: string;
  /** The address to put back in the field after an error. */
  email?: string;
}

export function signupPage(input: SignupPageInput): string {
  return page(
    NEWSLETTER_NAME,
    `<section class="card">
  <h1 class="brand">${escape(NEWSLETTER_NAME)}</h1>
  <p class="tagline">${escape(TAGLINE)}</p>
  <p class="promise">${escape(SIGNUP_PROMISE)}</p>
  <div class="divider" aria-hidden="true"></div>
  <form method="post" action="/">
    <div>
      <label for="email">Email address</label>
      <input id="email" type="email" name="email" autocomplete="email" inputmode="email" placeholder="you@domain.com" required value="${escape(input.email ?? "")}">
    </div>
    ${input.error ? `<p class="error" role="alert">${escape(input.error)}</p>` : ""}
    <div class="turnstile-wrap">
      <div class="cf-turnstile" data-sitekey="${escape(input.turnstileSiteKey)}" data-theme="dark"></div>
    </div>
    <button type="submit">Subscribe</button>
  </form>
  <p class="consent">From ${escape(SENDER.name)}. Unsubscribe any time.</p>
</section>`,
    '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>',
  );
}

const statusPage = (
  title: string,
  badgeTone: "purple" | "cyan" | "orange",
  badgeLabel: string,
  heading: string,
  content: string,
) =>
  page(
    `${title} — ${NEWSLETTER_NAME}`,
    `<section class="card">
  <p class="eyebrow">${escape(NEWSLETTER_NAME)}</p>
  <div class="status-badge ${badgeTone}"><span class="status-dot" aria-hidden="true"></span>${escape(badgeLabel)}</div>
  <h1 class="status-title">${escape(heading)}</h1>
  ${content}
</section>`,
  );

export const checkInboxPage = () =>
  statusPage(
    "Check your inbox",
    "purple",
    "One step left",
    "Check your inbox to confirm",
    '<p class="status-copy">Open the email we just sent and click the confirmation button to start receiving the newsletter.</p>',
  );

export const subscribedPage = () =>
  statusPage(
    "You're subscribed",
    "cyan",
    "Confirmed",
    "You're subscribed",
    '<p class="status-copy">Your first welcome email is on its way.</p>',
  );

export const alreadyConfirmedPage = () =>
  statusPage(
    "Already confirmed",
    "purple",
    "All set",
    "Already confirmed",
    '<p class="status-copy">This confirmation link has already been used. You are subscribed.</p>',
  );

export const linkReplacedPage = () =>
  statusPage(
    "This link was replaced",
    "orange",
    "Link superseded",
    "This link was replaced",
    '<p class="status-copy">A newer confirmation email was sent. Sign up again to get a fresh link.</p><a class="cta-link" href="/">Sign up again</a>',
  );
