ALTER TABLE subscribers ADD COLUMN mirror_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscribers ADD COLUMN transactional_opt_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE welcome_deliveries ADD COLUMN claimed_at TEXT;

CREATE TRIGGER replace_confirmation AFTER INSERT ON confirmation_tokens
BEGIN
  UPDATE confirmation_tokens SET replaced_at=NEW.created_at
  WHERE subscriber_id=NEW.subscriber_id AND token_hash<>NEW.token_hash
    AND used_at IS NULL AND replaced_at IS NULL;
END;

CREATE TRIGGER subscriber_confirmed AFTER UPDATE OF used_at ON confirmation_tokens
WHEN OLD.used_at IS NULL AND NEW.used_at IS NOT NULL
BEGIN
  UPDATE subscribers SET status='subscribed', confirmed_at=NEW.used_at,
    unsubscribed_at=NULL, mirror_pending=1 WHERE id=NEW.subscriber_id;
  INSERT INTO welcome_deliveries(subscriber_id,position,due_at,status)
    VALUES(NEW.subscriber_id,1,NEW.used_at,'scheduled')
    ON CONFLICT(subscriber_id,position) DO NOTHING;
END;

CREATE TRIGGER stop_delivery AFTER UPDATE OF status ON subscribers
WHEN NEW.status IN ('blocked','unsubscribed')
BEGIN
  UPDATE welcome_deliveries SET status='cancelled'
    WHERE subscriber_id=NEW.id AND status IN ('scheduled','failed');
  UPDATE confirmation_tokens SET replaced_at=coalesce(NEW.blocked_at,NEW.unsubscribed_at)
    WHERE subscriber_id=NEW.id AND used_at IS NULL AND replaced_at IS NULL;
END;
