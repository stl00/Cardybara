# Cardybara · 卡疲扒拉

A credit-card wallet and benefits organizer delivered as a PWA, with an optional conversational assistant (DeepSeek) and an experimental read-only bank connector (a Chrome extension that feeds the PWA). React, Ant Design and Manifest V3.

**Direction (2026-12-13, #1112):** the PWA is the only interface. The extension is becoming a headless connector with no wallet or popup of its own. Until that work merges, the extension package described below still contains the wallet; sections that describe it are the current state, not the target.

**Status: developer alpha. Not published in the Chrome Web Store.** This release is intended for existing-wallet testers, not a complete onboarding experience for every cardholder.

## What works, and what is still limited

- Packaged wallet UI, three languages, card artwork and public benefit knowledge.
- Manual fee cycles, fee waivers/refunds, Credit usage and separate-currency metrics.
- Experimental bank-page collection for Amex US and HK, Chase, Bank of America, HSBC HK, Standard Chartered HK and Citi US. It reads balance, statement amount, minimum payment and due date for every card, and rewards for Amex Membership Rewards and Chase Ultimate Rewards only. Other programmes show as not collected. Amex Canada is archived. Real evidence comes from one development account and is no guarantee for other users or products.
- Unknown amounts remain unknown. A due date printed without a year is stored as printed; the wallet shows it with the year nearest the day it was read, marked as inferred. A no-payment message does not manufacture a numeric minimum or due date.
- Start with an empty wallet: choose a bank to read identifiable masked card headings. If discovery cannot confirm a card, add it yourself: pick its product from the same catalogue (with its art, benefits and credits) or type a name, and its last 4–5 digits. Any card's name and last digits can be corrected by hand; a correction outlives later bank refreshes and can be reset to what the bank showed. The annual fee date is never read from bank pages: set it per card, and anniversary credits and fee reminders use it; until then they stay cycle-unknown. No existing backup is required. Discovery is conservative and still requires real bank acceptance for each provider.
- AI is optional and needs the user's own model key. There is no shared service, embedded developer key or included cloud quota. The wallet's manual features work without AI.

## One product, development first

`npm run dev` runs the same React application from `src/` on loopback, with source updates reflected in the browser. Its parser/agent API uses the same server handler as the built preview; there is no separate local product. It also runs the real collector without an installed extension: see "本地真实采集" in `docs/DEBUGGING.md`. `npm run debug:bank` replays bank samples and runs the shared collector/state-machine regressions without rebuilding or installing the extension.

Develop and verify locally first. Commit the source, then let PR CI run tests and produce the extension artifact. Use that exact CI artifact for the final Chrome-specific installation/permission/background/restart acceptance. Do not use manual copies into an installed extension directory as the ordinary development loop. `npm run preview:wallet` is only for inspecting a previously built frontend.

## Run and test

```sh
npm ci
npm run init:local
npm run build
npm run dev
```

Open http://127.0.0.1:8776. `init:local` creates an empty seed only when none exists. Add a card or connect a bank from the empty wallet. Backup import is optional; never upload personal backups to GitHub.

For optional AI in the extension, open the wallet from the extension, go to Settings and paste your own key under **AI model key**. Saving asks Chrome to let the extension reach the provider's API host. The key stays in the extension's local storage and goes only to that host; chat, card recognition and consented bank parsing use it. For the source wallet at `npm run dev`, the local server reads a key from `.env.local` instead. Enable any bank-data cloud parsing only after reviewing its consent settings.

```sh
npm run test:refresh
npm run check:agent
npm run check:coupons
npm run build:release
npm run check:release-package
```

`npm run check:release` queues on one machine: its `precheck:release` hook (`scripts/release-lock.mjs`) waits while another run of it is in progress, because two at once time out each other's browser tests. The wait is printed once a minute; CI does not queue.

Where new tests and strings go, so parallel changes do not edit the same lines:

- **Tests:** add `tests/<feature>.test.mjs`. `npm run test:refresh` (`scripts/run-tests.mjs`) runs every `tests/**/*.test.mjs` except the few listed in that script's `SEPARATE`, each of which names the npm script that runs it instead; no `package.json` edit is needed. A narrower script such as `check:chase` still lists its own files.
- **UI strings:** keys are the zh-CN text; add the `en-US` and `zh-TW` entries to the `src/i18n/<area>.json` file for the feature (`app`, `cards`, `banks`, `assistant`, `benefits`, `rewards`, `payments`, `purchase`, `onboarding`, `extension`, `knowledge`, `knowledge-rules`, or `common` for text shared across areas). A new area file also needs an import line in `src/i18n/index.js`. The build fails if a key is in two files or a file is not imported. Curate scripts read and write the catalog through `scripts/i18n_catalog.py`.

Unzip the generated `release/cardybara-*.zip`. In a **new Chrome profile**, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and select the extracted folder containing `manifest.json`. Click the Cardybara toolbar icon, then **Open Cardybara**. ZIP files are testing artifacts, not one-click installers. Do not import an owner's backup during fresh-user acceptance. Do not uninstall or replace an existing personal wallet for this test.

## CI/CD

The PWA is the release train: a green `main` deploys it (see `docs/RELEASE.md`, "Channels"). The extension ZIP below is the connector's gated release; its checks move from "wallet inside the extension" to "PWA + connector" in #1120.

Pull requests and main commits run source/history hygiene checks, the combined tests, agent evals, coupon validation, production build and ZIP audit. The resulting ZIP and checksums are uploaded as Actions artifacts. A matching `v*` tag creates a **draft prerelease**, never a public release. Actual Chrome installation, fresh-user bank readback, restart and upgrade acceptance must pass for the exact ZIP checksum before `scripts/promote-release.mjs` will publish that draft. Simulated tests do not satisfy this gate. Chrome Web Store submission remains separate. No bank login or model key belongs in CI.

See [release readiness](docs/RELEASE.md), [privacy](PRIVACY.md), [security](SECURITY.md) and [store listing draft](docs/STORE_LISTING.md).

Public bank product images and source documents belong to their respective owners. This project is not affiliated with or endorsed by those banks. Preserve asset attributions and third-party notices.
