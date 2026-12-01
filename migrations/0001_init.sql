-- Woodze accounts and cloud projects (docs/BACKEND.md §2)

CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  google_sub  TEXT NOT NULL UNIQUE,
  email       TEXT NOT NULL,
  name        TEXT NOT NULL,
  picture     TEXT,
  created_at  TEXT NOT NULL
);

-- only the SHA-256 of the session token is stored
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- one row per project; `data` is the project JSON (as inside a .woodze.json file)
CREATE TABLE projects (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  name        TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  data        TEXT NOT NULL,
  thumb       TEXT,
  parts       INTEGER NOT NULL DEFAULT 0,
  components  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX projects_recent ON projects(user_id, updated_at DESC);
