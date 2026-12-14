# Cardybara

The PWA is the product and the only interface; the Chrome extension is becoming a headless bank connector that feeds it (owner decision 2026-12-13; target state, #1112: today the package still contains the wallet and a popup). Build no new screen inside the extension. Read README.md and docs/RELEASE.md before release work. Keep Ant Design defaults and three languages. Never commit personal wallet data, runtime financial evidence, API keys, cookies or authentication codes. Tests use synthetic fixtures.

Bank collection is read-only. Missing amounts/dates remain unknown, yearless dates are stored as printed and the wallet takes their year only from the day they were read, and reward pools require evidence. Do not treat a build/package/test as real bank acceptance. Reading a bank's card-linked offers is allowed; adding or activating one is not. An alpha is not a Chrome Web Store release. Never upload bank data or credentials to public issues or CI artifacts.
