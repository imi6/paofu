CREATE TABLE IF NOT EXISTS telegram_subscriptions (
  member_id VARCHAR(128) NOT NULL PRIMARY KEY,
  recipient_hash CHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS telegram_notification_outbox (
  seq BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
  event_key CHAR(64) NOT NULL PRIMARY KEY,
  member_id VARCHAR(128),
  kind VARCHAR(32),
  due_at BIGINT,
  attempts INT NOT NULL DEFAULT 0,
  KEY telegram_notification_due (due_at, seq),
  KEY telegram_notification_member (member_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
