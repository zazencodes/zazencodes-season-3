import type { Environment } from "./constants";

export type SubscriberStatus = "pending" | "subscribed" | "unsubscribed" | "blocked";
export type SubscriberSource = "signup" | "admin";
export type MailType = "confirmation" | "welcome_1" | "welcome_2" | "welcome_3";
export type NewsletterStatus = "draft" | "sending" | "sent" | "failed";

/**
 * The editor document. A ProseMirror/Tiptap JSON document; the editor lane
 * defines the node set and the email renderer turns it into HTML.
 */
export type EmailDocument = { type: "doc"; content: unknown[] };

export interface Subscriber {
  id: number;
  email: string;
  status: SubscriberStatus;
  source: SubscriberSource;
  signedUpAt: string;
  confirmedAt: string | null;
  unsubscribedAt: string | null;
  blockedAt: string | null;
  blockedReason: "hard_bounce" | "spam_complaint" | null;
  /** Welcome emails sent so far, 0 to 3. */
  welcomeSent: number;
}

export interface MailLogEntry {
  id: number;
  recipient: string;
  type: MailType;
  subject: string;
  sentAt: string;
  result: "accepted" | "failed";
  error: string | null;
}

export interface Newsletter {
  id: number;
  subject: string;
  previewText: string;
  body: EmailDocument;
  status: NewsletterStatus;
  listName: string | null;
  recipientCount: number | null;
  sentAt: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WelcomeEmail {
  position: 1 | 2 | 3;
  subject: string;
  previewText: string;
  body: EmailDocument;
  delayDays: number;
  updatedAt: string;
}

export interface AppInfo {
  environment: Environment;
  listName: string;
  publicBaseUrl: string;
}
