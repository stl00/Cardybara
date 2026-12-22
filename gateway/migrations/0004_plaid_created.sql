-- Plaid Items created, one row per Item ever exchanged (#861 follow-up). The trial plan counts every Item it ever created
-- against its cap, removed ones included (/item/remove frees nothing), so the rows of plaid_items alone undercount. A row
-- holds a random id and the creation time only: no item id, user id, institution or token, so it is not personal data,
-- is not in TABLES of gateway/src/accounts.js and stays when an account is deleted. Items created before this table
-- existed are covered by the KV setting `settings.alerts.plaidItemsBefore` (docs/GATEWAY.md "Plaid connection slots").
CREATE TABLE IF NOT EXISTS plaid_items_created (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
