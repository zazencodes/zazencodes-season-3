/**
 * The admin API contract between the admin worker (src/server) and the app
 * (src/app). All routes live under /api and, apart from /api/auth/*, require
 * a signed-in session cookie. Errors are JSON `ApiError` with a non-2xx status.
 *
 * Lane ownership:
 *   auth, app info          -> app shell lane   (src/server/routes/admin/auth.ts)
 *   subscribers, mail log,
 *   brevo status            -> hosted lane      (src/server/routes/admin/subscribers.ts, mail-log.ts, brevo.ts)
 *   newsletters, welcome,
 *   images, preview         -> editor lane      (src/server/routes/admin/newsletters.ts, welcome.ts, images.ts)
 */
import type {
  AppInfo,
  EmailDocument,
  MailLogEntry,
  Newsletter,
  Subscriber,
  SubscriberStatus,
  WelcomeEmail,
} from "./types";

export interface ApiError {
  error: string;
}

// --- auth (app shell lane) ---
// GET  /api/auth/state            -> AuthState
// POST /api/auth/setup            SetupRequest   -> 204   (only when no owner exists)
// POST /api/auth/sign-in          SignInRequest  -> 204   (sets the session cookie)
// POST /api/auth/sign-out                        -> 204
export interface AuthState {
  ownerExists: boolean;
  signedIn: boolean;
}
export interface SetupRequest {
  password: string;
}
export interface SignInRequest {
  password: string;
}

// GET /api/app -> AppInfo

// --- subscribers (hosted lane) ---
// GET    /api/subscribers?status=&q=  -> SubscriberList
// POST   /api/subscribers             AddSubscriberRequest -> Subscriber
// DELETE /api/subscribers/:id                              -> 204
export interface SubscriberList {
  counts: Record<SubscriberStatus, number>;
  subscribers: Subscriber[];
}
export interface AddSubscriberRequest {
  email: string;
}

// --- mail log (hosted lane) ---
// GET /api/mail-log            -> MailLogEntry[]
// GET /api/mail-log/:id/html   -> text/html, the exact email sent

// --- brevo status (hosted lane) ---
// GET /api/brevo/status -> BrevoStatus
export interface BrevoStatus {
  apiKey: "valid" | "invalid";
  sendingDomainAuthenticated: boolean;
  senderVerified: boolean;
  listId: number | null;
  /** Empty when ready; otherwise why newsletters cannot be sent. */
  problems: string[];
}
export type { MailLogEntry };

// --- newsletters (editor lane) ---
// GET    /api/newsletters                 -> Newsletter[]
// POST   /api/newsletters                 -> Newsletter (empty draft)
// GET    /api/newsletters/:id             -> Newsletter
// PATCH  /api/newsletters/:id             NewsletterUpdate -> Newsletter (drafts only)
// DELETE /api/newsletters/:id             -> 204 (drafts only)
// POST   /api/newsletters/:id/duplicate   -> Newsletter
// GET    /api/newsletters/:id/send-check  -> SendCheck
// POST   /api/newsletters/:id/send-test   -> 204
// POST   /api/newsletters/:id/send        SendRequest -> Newsletter
export interface NewsletterUpdate {
  subject?: string;
  previewText?: string;
  body?: EmailDocument;
}
export interface SendCheck {
  listName: string;
  recipientCount: number;
  /** Empty when Send is available; otherwise the reasons shown on the button. */
  blockers: string[];
}
export interface SendRequest {
  /** The count shown in the confirmation; the send is refused if it changed. */
  recipientCount: number;
}

// --- welcome sequence (editor lane) ---
// GET   /api/welcome                     -> WelcomeEmail[]
// PATCH /api/welcome/:position           WelcomeUpdate -> WelcomeEmail
// POST  /api/welcome/:position/send-test -> 204
export interface WelcomeUpdate {
  subject?: string;
  previewText?: string;
  body?: EmailDocument;
}

// --- preview and images (editor lane) ---
// POST /api/preview   PreviewRequest -> text/html, the email as recipients get it
// POST /api/images    multipart (file) -> ImageUpload
// Public: GET /images/:key serves stored images (hosted lane serves the route)
export interface PreviewRequest {
  subject: string;
  previewText: string;
  body: EmailDocument;
  kind: "newsletter" | "welcome";
}
export interface ImageUpload {
  url: string;
  width: number;
  height: number;
}

export type { AppInfo, Newsletter, Subscriber, WelcomeEmail };
