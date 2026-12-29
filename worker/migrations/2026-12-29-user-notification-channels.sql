-- 个人推送通知（Bark / NotifyMe / ntfy / Webhook）：每人每通道一份配置。
-- 开关沿用 Telegram 的约定：1 = 开启，0 = 关闭；凭证与加密密钥明文存在 config JSON 里。
-- last_notified_at 是每收件人每通道 1 分钟节流的原子 claim 位。
CREATE TABLE IF NOT EXISTS user_notification_channels (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('bark', 'notifyme', 'ntfy', 'webhook')),
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  config TEXT NOT NULL DEFAULT '{}',
  last_notified_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, channel)
);
