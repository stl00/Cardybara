-- OAuth for an outside agent (stl00/Cardybara#1397, epic #1392; docs/GATEWAY.md "Agent access"). Applied after 0004 with the
-- same `wrangler d1 migrations apply` command. Nothing here is read while the switch AGENT_OAUTH is off.
-- Tokens, codes and refresh tokens are stored only as SHA-256 hashes. oauth_clients holds what an agent said about itself
-- at registration (unverified name, redirect URIs) and no user data; a client row goes when its last grant is deleted with
-- the account, and a never-used one is purged by gateway/src/oauth.js. The other three tables name a user and are emptied
-- for that user on account deletion, password reset and password change (oauth.js revokeAllGrants / deleteUserAgents).
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  scopes TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL,
  prev_refresh_hash TEXT NOT NULL,
  refresh_expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_grants_user ON oauth_grants (user_id);
CREATE INDEX IF NOT EXISTS oauth_grants_refresh ON oauth_grants (refresh_hash);
CREATE INDEX IF NOT EXISTS oauth_grants_prev ON oauth_grants (prev_refresh_hash);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scopes TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  grant_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_codes_user ON oauth_codes (user_id);
CREATE TABLE IF NOT EXISTS oauth_access (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_access_grant ON oauth_access (grant_id);
CREATE INDEX IF NOT EXISTS oauth_access_user ON oauth_access (user_id);
