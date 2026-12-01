-- Per-account settings (docs/BACKEND.md §2): one JSON document per user,
-- validated by userSettingsSchema (src/model/fasteners.ts). Today: the
-- user's custom fasteners.
CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
