# Security

Do not post wallet exports, bank credentials, API keys, full card numbers or sensitive screenshots in public issues. For a vulnerability, use GitHub private vulnerability reporting when enabled; public issues should contain only a minimal synthetic reproduction. Never send real bank credentials for testing.

CI and release packages must remain free of private wallet snapshots, credentials and personal runtime evidence. No remote code, model-generated JavaScript execution, payments, transfers, redemptions or settings changes are part of the connector; its only bank write is adding a card-linked offer the user chose, started by the user's tap (#1226). Bank-page text and model responses are untrusted and require bounded parsing, card identity checks and source validation.

The optional chat sync (#1227) is end-to-end encrypted: turns are AES-256-GCM ciphertext made in the browser, bound to their key, conversation and turn id. The random 256-bit chat key reaches the server only wrapped, under a 120-bit recovery code and optionally a passkey's WebAuthn PRF output (HKDF-SHA-256); each device keeps only non-extractable keys derived from it. The server sees conversation ids, keyed turn ids, sizes and times, and could withhold or delete rows but not read, alter or swap them unnoticed. It does not protect against a compromised device or a malicious build of the web app, which serves the code that encrypts. Turning sync off on a lost device needs a fresh start (delete the server copy, new recovery code) on another one; changing the password alone signs the lost device out but does not change the chat key.

This is an alpha; known product limits are in docs/RELEASE.md. Public product artwork/terms retain their third-party attribution. No general license is granted for third-party material by this repository.

Dependency audit at alpha preparation found three low-severity transitive advisories through the UI dependency tree and no moderate/high/critical runtime advisories. CI blocks high/critical runtime advisories. Do not force a breaking downgrade merely to suppress an advisory; review the dependency's supported fix.
