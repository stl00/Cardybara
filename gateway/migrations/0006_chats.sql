-- The account's copy of the assistant's chat history (stl00/Cardybara#1227; docs/GATEWAY.md "Chat history"). Applied after 0005
-- with the same `wrangler d1 migrations apply` command. Readable on the server, like the wallet copy. chat_state numbers every
-- stored change; copy_id tells a device that the copy it knew is gone (account deleted and made again). gateway/src/chats.js
-- empties both tables for a user when the account is deleted, and purges conversations past their 90 days.
CREATE TABLE IF NOT EXISTS chat_state (
  user_id TEXT PRIMARY KEY,
  copy_id TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chat_items (
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  size INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, conversation_id, turn_id)
);
CREATE INDEX IF NOT EXISTS chat_items_seq ON chat_items (user_id, seq);
CREATE INDEX IF NOT EXISTS chat_items_updated ON chat_items (updated_at);
