export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  ENVIRONMENT: string;
  PUBLIC_BASE_URL: string;
  BREVO_API_KEY: string;
  /** Hosted worker only. */
  TURNSTILE_SITE_KEY?: string;
  /** Hosted worker only. */
  TURNSTILE_SECRET_KEY?: string;
}
