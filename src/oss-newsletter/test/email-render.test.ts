import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { escapeHtml, InvalidDocumentError } from "../src/server/email/document";
import { isBodyEmpty } from "../src/shared/send-blockers";
import { renderConfirmationEmail, renderEmail, UNSUBSCRIBE_PLACEHOLDER } from "../src/server/email/render";
import { listWelcomeEmails } from "../src/server/newsletters/store";
import { FOOTER_ADDRESS_LINES, IMAGE_BASE_URL, NEWSLETTER_NAME } from "../src/shared/constants";
import { doc, paragraph } from "./editor-helpers";

const image = (attrs: Record<string, unknown>) => ({
  type: "image",
  attrs: { src: `${IMAGE_BASE_URL}/a.png`, alt: "A diagram", width: 1200, height: 600, ...attrs },
});

const content = (body = doc(paragraph("Hello"))) => ({ subject: "Agents", previewText: "This week: agents", body });

describe("renderEmail", () => {
  it("renders every formatting option the editor offers", () => {
    const { html } = renderEmail(
      content(
        doc(
          { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Heading" }] },
          { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Subheading" }] },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "bold", marks: [{ type: "bold" }] },
              { type: "text", text: "italic", marks: [{ type: "italic" }] },
              { type: "text", text: "link", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
              { type: "hardBreak" },
            ],
          },
          { type: "bulletList", content: [{ type: "listItem", content: [paragraph("one")] }] },
          { type: "orderedList", attrs: { start: 1 }, content: [{ type: "listItem", content: [paragraph("first")] }] },
          { type: "blockquote", content: [paragraph("quoted")] },
          { type: "horizontalRule" },
          { type: "button", attrs: { href: "https://example.com/x.pdf", label: "Download" } },
          image({}),
        ),
      ),
    );
    expect(html).toContain(">Heading</h2>");
    expect(html).toContain(">Subheading</h3>");
    expect(html).toMatch(/<strong[^>]*>bold<\/strong><em>italic<\/em><a href="https:\/\/example.com"[^>]*>link<\/a><br>/);
    expect(html).toMatch(/<ul[^>]*><li[^>]*><p[^>]*>one<\/p><\/li><\/ul>/);
    expect(html).toMatch(/<ol style[^>]*><li[^>]*><p[^>]*>first<\/p><\/li><\/ol>/);
    expect(html).toContain("border-left:3px solid");
    expect(html).toContain("border-top:1px solid");
    expect(html).toMatch(/<a href="https:\/\/example.com\/x.pdf"[^>]*>Download<\/a>/);
    // Scales to the email's width: never wider than the content column, shrinking on a phone.
    expect(html).toContain(`<img src="${IMAGE_BASE_URL}/a.png" alt="A diagram" width="536" style="display:block;width:100%;max-width:536px;height:auto;`);
  });

  it("keeps small images at their own size", () => {
    expect(renderEmail(content(doc(image({ width: 200, height: 100 })))).html).toContain('width="200" style="display:block;width:100%;max-width:200px;');
  });

  it("ends with the footer: unsubscribe link, name and address", () => {
    const { html, subject } = renderEmail(content());
    expect(subject).toBe("Agents");
    const footer = html.slice(html.indexOf(escapeHtml(NEWSLETTER_NAME)));
    expect(footer).toContain(`<a href="${UNSUBSCRIBE_PLACEHOLDER}"`);
    for (const line of FOOTER_ADDRESS_LINES) expect(footer).toContain(escapeHtml(line));
    expect(html.indexOf("Hello")).toBeLessThan(html.indexOf(escapeHtml(NEWSLETTER_NAME)));
  });

  it("puts the preview text in a hidden preheader before the body", () => {
    const { html } = renderEmail(content());
    expect(html).toMatch(/<div style="display:none;[^"]*">This week: agents/);
    expect(html.indexOf("This week: agents")).toBeLessThan(html.indexOf("Hello"));
  });

  it("escapes text and attributes", () => {
    const { html } = renderEmail({ subject: "<b>", previewText: "", body: doc(paragraph(`<script>"x"</script>`)) });
    expect(html).toContain("&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<title>&lt;b&gt;</title>");
  });

  it("refuses anything outside the editor's node set", () => {
    const bad = [
      doc({ type: "codeBlock", content: [] }),
      doc({ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "strike" }] }] }),
      doc({ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }),
      doc({ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "x" }] }),
      doc(image({ src: "https://elsewhere.example.com/a.png" })),
      doc(image({ alt: "" })),
      doc(image({ width: undefined })),
      doc({ type: "button", attrs: { href: "https://x.com", label: "" } }),
    ];
    for (const body of bad) expect(() => renderEmail(content(body))).toThrow(InvalidDocumentError);
  });

  it("treats a body with no text, image, button or divider as empty", () => {
    expect(isBodyEmpty(doc({ type: "paragraph" }, paragraph("  ")))).toBe(true);
    expect(isBodyEmpty(doc({ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] }))).toBe(true);
    expect(isBodyEmpty(doc(image({})))).toBe(false);
    expect(isBodyEmpty(doc({ type: "horizontalRule" }))).toBe(false);
  });
});

describe("renderConfirmationEmail", () => {
  it("has the subject, one line, one Confirm subscription button and the closing line", () => {
    const { subject, html } = renderConfirmationEmail("http://localhost:8788/confirm/abc?x=1&y=2");
    expect(subject).toBe("Confirm your subscription");
    expect(html).toContain(`You signed up for ${escapeHtml(NEWSLETTER_NAME)}`);
    expect(html).toMatch(/<a href="http:\/\/localhost:8788\/confirm\/abc\?x=1&amp;y=2"[^>]*>Confirm subscription<\/a>/);
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain("If you didn't sign up, ignore this email and you'll hear nothing more.");
  });
});

describe("welcome emails (migration 0003)", () => {
  it("seeds three emails, 0, 3 and 3 days apart, each with its download button", async () => {
    const emails = await listWelcomeEmails(env.DB);
    expect(emails.map((e) => [e.position, e.delayDays])).toEqual([[1, 0], [2, 3], [3, 3]]);
    emails.forEach((email, i) => {
      const { html } = renderEmail(email);
      expect(html).toMatch(new RegExp(`<a href="https://example.com/downloads/welcome-${i + 1}.pdf"[^>]*>Download`));
      expect(html).toContain(UNSUBSCRIBE_PLACEHOLDER);
    });
    expect(renderEmail(emails[2]).html).toContain("regular <strong");
  });
});
