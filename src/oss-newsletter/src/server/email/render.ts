/**
 * Owned by the editor lane. Turns editor documents into the exact HTML that
 * recipients get, and renders the confirmation email.
 */
import { FOOTER_ADDRESS_LINES, NEWSLETTER_NAME } from "../../shared/constants";
import type { EmailDocument } from "../../shared/types";
import { escapeHtml, renderButton, renderDocument } from "./document";
import { COLORS, EMAIL_WIDTH, FONT } from "./style";

/** Brevo replaces this with the recipient's unsubscribe link, in campaigns and transactional sends. */
export const UNSUBSCRIBE_PLACEHOLDER = "{{ unsubscribe }}";

export interface RenderedEmail {
  subject: string;
  html: string;
}

export interface EmailContent {
  subject: string;
  previewText: string;
  body: EmailDocument;
}

/** Hidden preheader: the inbox shows it after the subject. The padding keeps body text from trailing it. */
function preheader(text: string): string {
  if (text.trim() === "") return "";
  return `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${COLORS.background}">${escapeHtml(text)}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>`;
}

function footer(): string {
  const address = FOOTER_ADDRESS_LINES.map(escapeHtml).join("<br>");
  return `<tr><td class="content" style="padding:28px 32px 40px;border-top:1px solid ${COLORS.rule}">
<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:1.6;font-weight:600;color:${COLORS.text}">${escapeHtml(NEWSLETTER_NAME)}</p>
<p style="margin:0 0 16px;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLORS.muted}">${address}</p>
<p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLORS.muted}"><a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:${COLORS.muted};text-decoration:underline">Unsubscribe</a></p>
</td></tr>`;
}

function page(subject: string, preheaderText: string, rows: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&amp;display=swap" rel="stylesheet">
<style>
body{margin:0;padding:0;background-color:${COLORS.background}}
a{color:${COLORS.link}}
@media (max-width:620px){.content{padding-left:22px!important;padding-right:22px!important}}
</style>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.background}" bgcolor="${COLORS.background}">
${preheader(preheaderText)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.background}" style="background-color:${COLORS.background}">
<tr><td align="center" style="padding:0">
<table role="presentation" width="${EMAIL_WIDTH}" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.background}" style="width:100%;max-width:${EMAIL_WIDTH}px;background-color:${COLORS.background}">
<tr><td style="height:3px;font-size:0;line-height:0;background-color:${COLORS.accent}" bgcolor="${COLORS.accent}">&nbsp;</td></tr>
${rows}
</table>
</td></tr>
</table>
</body>
</html>`;
}

const contentRow = (html: string) => `<tr><td class="content" style="padding:40px 32px 20px">${html}</td></tr>`;

/** A welcome email or newsletter, footer and unsubscribe link included. */
export function renderEmail(content: EmailContent): RenderedEmail {
  return {
    subject: content.subject,
    html: page(content.subject, content.previewText, contentRow(renderDocument(content.body)) + footer()),
  };
}

/** The opt-in email. Subject "Confirm your subscription", one line, one button, a closing line. */
export function renderConfirmationEmail(confirmUrl: string): RenderedEmail {
  const subject = "Confirm your subscription";
  const line = (text: string, color: string) =>
    `<p style="margin:0 0 24px;font-family:${FONT};font-size:17px;line-height:1.65;color:${color}">${escapeHtml(text)}</p>`;
  const body =
    line(`You signed up for ${NEWSLETTER_NAME}.`, COLORS.text) +
    renderButton(confirmUrl, "Confirm subscription") +
    line("If you didn't sign up, ignore this email and you'll hear nothing more.", COLORS.muted);
  return { subject, html: page(subject, "", contentRow(body)) };
}
