-- End-to-end encrypted chat history (stl00/Cardybara#1227; docs/GATEWAY.md "Chat history"). Applied after 0005 with the same
-- `wrangler d1 migrations apply` command. The server never holds the chat key: chat_wraps keeps it only encrypted under the
-- user's recovery code or a passkey's PRF output, and chat_items holds AES-GCM ciphertext. gateway/src/chats.js empties all
-- three tables for a user when the account is deleted, and purges conversations past their 90 days.
CREATE TABLE IF NOT EXISTS chat_keys (
  user_id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_wraps (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  salt TEXT NOT NULL,
  iv TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS chat_items (
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  iv TEXT NOT NULL,
  data TEXT NOT NULL,
  size INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, conversation_id, turn_id)
);
CREATE INDEX IF NOT EXISTS chat_items_seq ON chat_items (user_id, seq);
CREATE INDEX IF NOT EXISTS chat_items_updated ON chat_items (updated_at);
