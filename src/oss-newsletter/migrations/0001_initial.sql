-- One database per environment: relink-mail-test and relink-mail-live.
-- Times are ISO 8601 UTC strings.

CREATE TABLE owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

CREATE TABLE subscribers (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'subscribed', 'unsubscribed', 'blocked')),
  source TEXT NOT NULL CHECK (source IN ('signup', 'admin')),
  signed_up_at TEXT NOT NULL,
  confirmed_at TEXT,
  unsubscribed_at TEXT,
  blocked_at TEXT,
  blocked_reason TEXT CHECK (blocked_reason IN ('hard_bounce', 'spam_complaint')),
  brevo_contact_id INTEGER
);

CREATE INDEX subscribers_status ON subscribers (status);

-- A link stays valid until used or replaced by a newer one.
CREATE TABLE confirmation_tokens (
  token_hash TEXT PRIMARY KEY,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  used_at TEXT,
  replaced_at TEXT
);

CREATE INDEX confirmation_tokens_subscriber ON confirmation_tokens (subscriber_id);

-- The three welcome emails. Body is the editor document (JSON).
CREATE TABLE welcome_emails (
  position INTEGER PRIMARY KEY CHECK (position IN (1, 2, 3)),
  subject TEXT NOT NULL,
  preview_text TEXT NOT NULL,
  body_json TEXT NOT NULL,
  delay_days INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

-- One row per subscriber per welcome email. The row for email N+1 is created
-- when email N is sent, due delay_days after that send.
CREATE TABLE welcome_deliveries (
  id INTEGER PRIMARY KEY,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position IN (1, 2, 3)),
  due_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'sent', 'cancelled', 'failed')),
  sent_at TEXT,
  UNIQUE (subscriber_id, position)
);

CREATE INDEX welcome_deliveries_due ON welcome_deliveries (status, due_at);

CREATE TABLE newsletters (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  preview_text TEXT NOT NULL,
  body_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'sending', 'sent', 'failed')),
  brevo_campaign_id INTEGER,
  list_name TEXT,
  recipient_count INTEGER,
  sent_at TEXT,
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE images (
  id INTEGER PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/gif')),
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

-- Every confirmation and welcome email sent, with the exact HTML.
CREATE TABLE mail_log (
  id INTEGER PRIMARY KEY,
  recipient TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('confirmation', 'welcome_1', 'welcome_2', 'welcome_3')),
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('accepted', 'failed')),
  error TEXT,
  brevo_message_id TEXT
);

CREATE INDEX mail_log_recipient_type ON mail_log (recipient, type, sent_at);

-- Cursors and other small state for the Brevo sync.
CREATE TABLE sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
