-- 好友关系由 status = 'accepted' 的行表示，双向查询 requester/target 任一方向。
-- 拒绝后可重发：重发时把旧行 status 改回 pending 并更新 updated_at（见应用层 upsert）。
CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (requester_id, target_id),
  CHECK (requester_id != target_id),
  FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_friend_requests_requester
  ON friend_requests(requester_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_friend_requests_target
  ON friend_requests(target_id, status, updated_at DESC);
