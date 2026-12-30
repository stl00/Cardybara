# Draft Chrome Web Store listing — not submitted

Name: Cardybara · 卡疲扒拉

Single purpose: organize a user's credit-card wallet and related billing/reward/benefit records, with optional read-only collection from supported bank pages, and adding a card-linked offer the user chose.

Short description: Local card wallet and benefits organizer with experimental read-only bank-page refresh, plus adding card-linked offers you choose.

Privacy policy draft URL: https://github.com/stl00/Cardybara/blob/main/PRIVACY.md
Support: https://github.com/stl00/Cardybara/issues (no personal financial data)

Bank permissions enable the built-in reader on the declared bank sites only. scripting executes packaged readers; storage persists local wallet/task data; alarms closes timed-out tasks and wakes the background worker when a reminder is due. notifications is optional, off by default and requested only when the user turns on bill and benefit reminders in Settings; the background worker uses it to show local reminders while Chrome is running, including with the wallet page closed, and sends nothing anywhere. The optional loopback permission is for local development only; no model provider host is requested, and bank pages are parsed by rules only. The assistant uses the Cardybara gateway with no invite code and no host permission (its requests are CORS requests the gateway allows for the extension); the optional gateway host permission is kept only for earlier builds and is not requested. Chat content and card-type recognition pass through the gateway to the model provider and are not stored by the gateway; there is no model-assisted bank parsing. To prevent abuse the gateway counts how much each person uses the assistant: signed out, by a salted hash of the network address (never the address itself), kept for one day; signed in, by a salted hash of the account, deleted after the month ends. The only bank write is adding a card-linked offer the user chose, started by the user's tap; nothing else on the bank page is changed. No payment, transfer, authentication-cookie access or remote executable code is requested.

Before submitting: complete new-user onboarding, hosted assistant on/off check, publisher contact/identity, actual permission/data declarations, synthetic-data screenshots and reviewer instructions. Disclose financial data handling even when local. Do not claim complete seven-bank support or provide personal bank credentials for review.
