/**
 * The editor document's node set and its email HTML. The document is Tiptap
 * JSON; any node, mark or attribute outside this set is an error, so a body
 * that would render wrongly fails loudly instead.
 */
import { IMAGE_BASE_URL } from "../../shared/constants";
import type { EmailDocument } from "../../shared/types";
import { COLORS, CONTENT_WIDTH, FONT } from "./style";

export class InvalidDocumentError extends Error {}

type Json = Record<string, unknown>;

interface Node {
  type: string;
  attrs?: Json;
  content?: Node[];
  text?: string;
  marks?: { type: string; attrs?: Json }[];
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fail(message: string): never {
  throw new InvalidDocumentError(message);
}

function asNode(value: unknown): Node {
  if (typeof value !== "object" || value === null || typeof (value as Json).type !== "string") {
    fail("Every node needs a type");
  }
  return value as Node;
}

function children(node: Node): Node[] {
  if (node.content === undefined) return [];
  if (!Array.isArray(node.content)) fail(`${node.type} content must be a list`);
  return node.content.map(asNode);
}

/** http, https and mailto only. */
export function checkUrl(value: unknown, what: string): string {
  if (typeof value !== "string") fail(`${what} needs a URL`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    fail(`${what} has an invalid URL: ${value}`);
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol)) fail(`${what} URL must be http, https or mailto: ${value}`);
  return value;
}

const p = (margin: string) =>
  `margin:${margin};font-family:${FONT};font-size:17px;line-height:1.65;color:${COLORS.text}`;

function renderText(node: Node): string {
  if (typeof node.text !== "string") fail("text node without text");
  let html = escapeHtml(node.text);
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case "bold":
        html = `<strong style="font-weight:600;color:${COLORS.text}">${html}</strong>`;
        break;
      case "italic":
        html = `<em>${html}</em>`;
        break;
      case "link":
        html = `<a href="${escapeHtml(checkUrl(mark.attrs?.href, "A link"))}" style="color:${COLORS.link};text-decoration:underline">${html}</a>`;
        break;
      default:
        fail(`Unsupported mark: ${mark.type}`);
    }
  }
  return html;
}

function renderInline(nodes: Node[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return renderText(n);
      if (n.type === "hardBreak") return "<br>";
      fail(`Unsupported inline node: ${n.type}`);
    })
    .join("");
}

const hasText = (nodes: Node[]) => nodes.some((n) => n.type !== "text" || (n.text ?? "").trim() !== "");

function renderImage(node: Node): string {
  const { src, alt, width, height } = node.attrs ?? {};
  if (typeof src !== "string" || !src.startsWith(`${IMAGE_BASE_URL}/`)) fail(`Image must be uploaded to ${IMAGE_BASE_URL}`);
  if (typeof alt !== "string" || alt.trim() === "") fail("Every image needs alt text");
  if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) <= 0 || (height as number) <= 0) {
    fail("Image needs its width and height");
  }
  const shown = Math.min(width as number, CONTENT_WIDTH);
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${shown}" style="display:block;width:100%;max-width:${shown}px;height:auto;border:0;outline:none;margin:0 0 24px;border-radius:6px;font-family:${FONT};font-size:14px;color:${COLORS.muted}">`;
}

export function renderButton(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px"><tr><td bgcolor="${COLORS.button}" style="border-radius:8px;background-color:${COLORS.button}"><a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:600;line-height:1.2;color:${COLORS.buttonText};text-decoration:none;border-radius:8px">${escapeHtml(label)}</a></td></tr></table>`;
}

function renderList(node: Node, tag: "ul" | "ol"): string {
  const start = tag === "ol" && typeof node.attrs?.start === "number" && node.attrs.start !== 1 ? ` start="${node.attrs.start}"` : "";
  const items = children(node).map((item) => {
    if (item.type !== "listItem") fail(`A list holds list items, got ${item.type}`);
    return `<li style="margin:0 0 8px;font-family:${FONT};font-size:17px;line-height:1.65;color:${COLORS.text}">${renderBlocks(children(item), "list")}</li>`;
  });
  return `<${tag}${start} style="margin:0 0 20px;padding:0 0 0 26px;color:${COLORS.text}">${items.join("")}</${tag}>`;
}

type Context = "body" | "list" | "quote";

const PARAGRAPH_MARGIN: Record<Context, string> = { body: "0 0 20px", list: "0 0 6px", quote: "0 0 12px" };

function renderBlock(node: Node, context: Context): string {
  switch (node.type) {
    case "paragraph": {
      const inline = children(node);
      if (!hasText(inline)) return "";
      return `<p style="${p(PARAGRAPH_MARGIN[context])}">${renderInline(inline)}</p>`;
    }
    case "heading": {
      const level = node.attrs?.level;
      const inline = children(node);
      if (!hasText(inline)) return "";
      if (level === 2) {
        return `<h2 style="margin:36px 0 14px;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:600;color:${COLORS.heading}">${renderInline(inline)}</h2>`;
      }
      if (level === 3) {
        return `<h3 style="margin:28px 0 10px;font-family:${FONT};font-size:19px;line-height:1.35;font-weight:600;color:${COLORS.subheading}">${renderInline(inline)}</h3>`;
      }
      fail(`Unsupported heading level: ${String(level)}`);
    }
    case "bulletList":
      return renderList(node, "ul");
    case "orderedList":
      return renderList(node, "ol");
    case "blockquote":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px"><tr><td style="border-left:3px solid ${COLORS.quote};padding:4px 0 4px 18px">${renderBlocks(children(node), "quote")}</td></tr></table>`;
    case "horizontalRule":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 32px"><tr><td style="border-top:1px solid ${COLORS.rule};font-size:0;line-height:0">&nbsp;</td></tr></table>`;
    case "image":
      return renderImage(node);
    case "button": {
      const label = node.attrs?.label;
      if (typeof label !== "string" || label.trim() === "") fail("Every button needs a label");
      return renderButton(checkUrl(node.attrs?.href, `The button "${label}"`), label);
    }
    default:
      fail(`Unsupported block: ${node.type}`);
  }
}

function renderBlocks(nodes: Node[], context: Context): string {
  return nodes.map((n) => renderBlock(n, context)).join("");
}

/** The body as email HTML. Throws InvalidDocumentError on anything outside the node set. */
export function renderDocument(doc: EmailDocument): string {
  const root = asNode(doc);
  if (root.type !== "doc") fail("The body must be a doc");
  return renderBlocks(children(root), "body");
}
