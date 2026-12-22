/**
 * The content blockers for a newsletter Send. The server's send-check and the
 * editor (which shows them live as you type) use these same rules and words.
 */
import type { EmailDocument } from "./types";

export const EMPTY_SUBJECT = "The subject is empty";
export const EMPTY_BODY = "The body is empty";

/** Nodes a reader sees even without any text in them. */
const VISIBLE_WITHOUT_TEXT = new Set(["image", "button", "horizontalRule"]);

function hasVisibleContent(node: unknown): boolean {
  if (typeof node !== "object" || node === null) return false;
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type !== undefined && VISIBLE_WITHOUT_TEXT.has(n.type)) return true;
  if (typeof n.text === "string" && n.text.trim() !== "") return true;
  return Array.isArray(n.content) && n.content.some(hasVisibleContent);
}

/** True when the body has no text, image, button or divider. */
export function isBodyEmpty(body: EmailDocument): boolean {
  return !hasVisibleContent(body);
}

export function contentBlockers(content: { subject: string; body: EmailDocument }): string[] {
  const blockers: string[] = [];
  if (content.subject.trim() === "") blockers.push(EMPTY_SUBJECT);
  if (isBodyEmpty(content.body)) blockers.push(EMPTY_BODY);
  return blockers;
}
