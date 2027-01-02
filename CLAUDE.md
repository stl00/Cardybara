# Cardybara — engineering guide for Claude

@AGENTS.md

Cardybara (卡疲扒拉) is a credit-card wallet delivered as a PWA: React 19 + Ant Design (own colours in `src/theme.js`, zh-CN / zh-TW / en). **The PWA is the primary and only interface (owner decision 2026-12-13, #1112).** The Manifest V3 Chrome extension is becoming a headless bank connector (target state): it will have no wallet or settings screen of its own, read bank pages read-only in the user's browser (statement fields, points, and card-linked offers, #1113) and hand the readings to the PWA. See "One product, one connector" below for what is already true and what is still being built. MVP scope: Amex US/HK, Chase, BOA, HSBC HK, SC HK, Citi US — balance, statement amount, minimum payment and due date for every card; rewards for Amex Membership Rewards and Chase Ultimate Rewards only. Amex CA: manual add only (no bank read, no connect). Amex UK (Preferred Rewards Gold, in pounds): added by hand, and read by the connector like the other Amex regions since #1382 (balance, statement, minimum, due date and Membership Rewards points, on en-GB pages only; real-page evidence still `unverified`).

Read before changing behaviour: `README.md`, `docs/DEBUGGING.md` (dev loop and evidence levels), `docs/RELEASE.md` (release gate), `docs/UI.md` (layout rules, before any change to a screen).

## Delivery lifecycle

Every change follows the same path. Do not skip steps or merge them together.

1. **Track** — non-trivial work starts from a GitHub issue (bug, feature or bank-coverage). Describe bank behaviour in words or with synthetic values; never paste real amounts, card numbers or screenshots into GitHub.
2. **Branch** — branch from an up-to-date `main`: `feat/…`, `fix/…`, `chore/…`, `docs/…`, `test/…`. One concern per branch. Never commit directly to `main`.
3. **Develop locally** — run the source with `npm run dev` and fix against the same code that ships. Reproduce bank problems as sanitized fixtures first; real bank pages are for confirming, not for iterating.
4. **Test** — a bug fix lands with a regression test that fails without it. Run the narrowest relevant check while iterating and `npm run check:release` before pushing. A PR that changes what an iPhone does with the PWA is also checked in the iOS simulator before merge (owner 2026-12-24, #1472): triggers and steps in `docs/RELEASE.md`, "iOS simulator check".
5. **Commit** — imperative subject ≤ 72 chars (`Fix Chase minimum when no payment is due`), body explains why. Keep commits buildable.
6. **Pull request** — push and open a PR against `main` using the template; link the issue (`Closes #n`). Start as draft while work is in progress.
7. **CI** — `Verify and package` must be green. Only a CI artifact can be a release candidate; a local `build:release` is for checks. Never hand-copy files into an installed extension directory.
8. **Review and merge** — an independent review agent that did not write the change reviews the PR. Claude squash-merges once CI is green and review findings are resolved (owner authorized 2026-11-03). After review is resolved, and the iOS simulator check has passed where step 4 asks for one, turn on GitHub auto-merge (`gh pr merge --squash --auto`) instead of waiting or asking the owner to watch CI (owner authorized 2026-11-04). If a PR falls behind `main`, update it, and re-review only when the update changes behaviour. Merging to `main` is integration, not a release or bank acceptance. Never force-push shared branches or bypass branch protection.
9. **Release** — the product release is the PWA: a green `main` deploys itself to Cloudflare Pages with no tag and no owner step (owner decision 2026-11-16, #373). See "One product, one connector" below.
   The **connector** (the Chrome extension) is the gated exception: tag `v<version>` (the product version at that commit, e.g. `v1.0.569`); CI creates a draft prerelease from the verified artifact. Promote only after the exact-artifact acceptance in `docs/RELEASE.md` passes. Tags, releases and store submissions always need the owner's go-ahead.

## Operating model

The owner is the top-level PM and sets outcomes. Claude is the orchestrator: it turns outcomes into GitHub milestones and issues, assigns workstreams, accepts results and reports progress.

Each workstream runs in its own session and git worktree, with one writer per area. Changes outside an area are requested from its owner with what is needed, why, and acceptance criteria.

| Workstream | Area | Outcome |
| --- | --- | --- |
| Wallet product (PWA) | `src/`, `src/i18n/*.json`, `scripts/web-build.mjs` | The one interface: UI and new-user flow, on phone and desktop |
| Connector infrastructure | Local dev collector, `extension-next/background.js`, `engine.js`, `protocol.js`, the PWA bridge | The PWA can start a real bank read and receive it |
| Banks | Bank adapters, navigation, parsing and reading recipes in `extension-next/`, fixtures | Every card and offer reads back correctly, per bank, and a page change is reported, not guessed |
| Release | `.github/`, `scripts/*release*`, acceptance scripts, `release.json` | PWA continuous deployment; an accepted connector package |

- Writers do not accept their own work; review is done by a separate read-only agent.
- Do not run bank workstreams in parallel until the connector infrastructure works, because they depend on it.
- Real bank pages are one shared resource: read one bank at a time. Amex regions share a login domain and their sessions replace each other.
- A bank that rejected automation is never retried by Claude in another browser, the owner's everyday Chrome included, whatever the consent. It goes through the connector's own route; if it also rejects the connector, mark it unsupported. See `docs/DEBUGGING.md`.
- Batch bank logins into one request to the owner instead of interrupting repeatedly. If a bank blocks automation, stop and report; never evade detection.

**Claude decides alone:** issues, branches, code, PRs, CI fixes, and merges to `main` as above. Choose reversible defaults by convention and report them afterwards.

**Only the owner:** tags, public extension releases, store submission, bank logins and device confirmations, and any new authorization or external service. When a decision is needed, ask one or two questions at a time, each with a recommendation and a one-line reason.

## One product, one connector

The PWA built from `src/` is the product and the only interface (owner decision 2026-12-13, #1112; it replaces "one source, two channels", 2026-11-16, #373). The Chrome extension is a helper for the PWA, never a second copy of it.

| Part | Artifact | Ships when | Gate |
| --- | --- | --- | --- |
| PWA (the product) | `dist/web` | every `main` commit whose build, web checks and mobile E2E jobs are all green | the deploy job `needs:` those jobs on the same commit |
| Connector (Chrome extension) | CI ZIP | owner tags `v<version>` | exact-artifact acceptance in `docs/RELEASE.md` |

**Target state, being built in #1112.** Until its sub-issues merge, the extension ZIP still packages the wallet (`dist/`) and a popup, bank reading can only be started from the wallet page inside the extension, and CI still tests that page. What this means for work started now:

- **No new interface in the extension.** No new popup, page, setting or string under `extension-next/`; a feature's UI is built for the PWA. Two exceptions: the guide the connector draws on the bank page while it reads (`guide.js`), which tells the user whose turn it is and can stop the read; and the connector's popup as a plain list of banks, where one click starts that bank's read (owner, 2026-12-29, #1595). A PR that adds extension-only UI is a review finding.
- **The connector's job** is to read bank pages and hand over allow-listed readings: to the desktop PWA over the bridge (#1114), and to other devices through account sync. It keeps no wallet of its own.
- **Reading must fail closed and be repairable fast** (#1113): two independent anchors per field, count coverage, `structure_changed` instead of a guess, reading steps as signed data that can be updated without a new package (data only, never code), and a fixture for every page change.
- **CI and release** move with #1120: checks that open a wallet page inside the extension are replaced by "PWA + connector against synthetic banks"; `release.json` then describes the connector only. Do not remove an existing gate before its replacement is green.

- **Where it deploys:** its own Pages project `cardybara-app`, its own workflow and a protected `web` environment. The product site (`site/`, `.github/workflows/site.yml`, project `cardybara`) is unchanged: manual only, production needs the owner's go-ahead. Creating the free `cardybara-app` project and `web` environment falls under the owner's standing Cloudflare operations authorization; a paid plan still needs the owner.
- **PR previews:** only for PRs from branches of this repository, triggered by `pull_request`. Never use `pull_request_target`; fork PRs get no deploy. The token has Pages: Edit only and lives in the `web` environment.
- **Platform adapter:** shared code never calls a platform API directly. Storage, notifications, bank collection and the assistant transport go through `src/platform/` (`extension.js`, `web.js`); a capability that is missing (bank collection when no connector is installed) is absent, not faked. A `chrome.*` call is allowed only in the adapter files under `src/platform/`: `extension.js`, and `connector.js` limited to `chrome.runtime.connect` for the connector bridge (owner 2026-12-13, #1114). Any other `chrome.*` call in `src/` is a review finding.
- **Versions:** both artifacts are built and tested from the same commit and carry one product version, `MAJOR.MINOR.BUILD` (e.g. `1.0.569`, owner decision 2026-12-13, #1137): `MAJOR.MINOR` is `release.json` `version`, changed by hand only for a big product change; `BUILD` is the commit count, so nobody bumps it (`scripts/version.mjs`, `docs/RELEASE.md`). The PWA's About page and the connector's manifest show it; "beta" is the channel, said in words. The web build's commit SHA is still sent to the gateway and ops. The PWA must keep working with an older installed connector and with none.
- **Web red lines,** enforced by the `dist/web` check script; a PR that breaks one cannot merge: the web wallet itself loads and reads no bank pages; bank data reaches it only from the user's own connector (allow-listed readings, over account sync and, on desktop Chrome, over the connector bridge (#1114), owner 2026-12-13; the bridge is extension messaging, not a network request, so it changes no CSP) or from Plaid-linked US credit cards for a signed-in account, through the gateway (owner 2026-11-16, Plaid added 2026-11-17, `PLAID_PLAN.md`); wallet data is uploaded only for a signed-in account with sync on (on by default after sign-in, owner 2026-11-23, #579), and bank credentials never are (#410; a signed-out or sync-off wallet uploads no wallet data; web push stores only a subscription and fire times, #380); no analytics, cookies or third-party requests (one exception to no analytics, owner 2026-12-13, #1126: the connector, never the web wallet, sends one content-free read-health line per bank read to the gateway, on by default with a switch in Settings, held to the allow-list of `extension-next/health-core.js`, #1132; a second exception, owner 2026-12-29, #1618: the web wallet's own check, off by default and switched on only by hand in one browser's storage, sends one line of version, fixed rule codes and counts, held to the allow-list of `src/walletCheckReport.js`, `docs/WALLET_CHECK.md`; one exception to no third-party requests: voice dictation may use the browser's own cloud speech service after the user's one-time consent, owner 2026-11-25, #654); CSP `connect-src` allows only the gateway; the static wallet needs no invite code.
- **Older cached builds keep running:** gateway routes stay backward compatible (change a shape under a new path such as `/v2/...`). Stored wallet data carries a format version; a change to it ships with a migration and its test, and a build that finds a newer version than it knows reads without writing and tells the user to reload. A deploy that changed the data format is fixed forward, never rolled back. A new service worker must take over from the previous one's cache.
- **Rollback:** for any other bad deploy, redeploy the previous green commit with `node scripts/web-rollback.mjs rollback`, which also pins production so the next merge does not undo it (`docs/RELEASE.md`, "Web rollback").

## Commands

```sh
npm ci && npm run init:local     # once; init never overwrites an existing wallet
npm run dev                      # source dev server (default 127.0.0.1:8776; pass -- --port N for another)
npm run check:fixtures           # parse-only pass over bank samples
npm run debug:bank               # field replays + the full regression list
npm run test:refresh             # collector / state machine / UI-logic regressions
npm run check:chase              # per-bank subsets: check:chase, check:hk
npm run check:agent              # chat agent tests + offline eval
npm run check:release            # everything CI runs, including build and package audit
npm run build:dev-extension      # local dev extension with Read now and diagnostics; never a release candidate
```

## Definition of done

- Tests and `npm run check:release` pass locally; CI is green on the PR.
- UI strings exist in all three languages (`src/i18n/<area>.json`; a key in two files fails the build).
- UI that names a merchant, category or programme uses `src/ItemLogo.jsx`, resolved from knowledge data rather than per-page lists; issuers and reward accounts use `BankMark`. Raw bank descriptions such as transaction merchants stay as read, because matching them risks false matches. `tests/logo-coverage.test.mjs` fails on a new credit or benefit with no icon.
- A logo ships only as an `approved` entry in `src/data/logos.json` with a local file and its source and terms in `public/ASSET-SOURCES.md`. Otherwise the item uses its category icon. Approving a mark whose terms forbid or do not clearly allow this use is the owner's decision; the owner made that decision for the current registry on 2026-11-03 (#50), and each new brand still needs its own.
- A card added to the library carries the issuer's own public card art (owner 2026-12-22, #1355; `tests/card-art-required.test.mjs`, `docs/CARD_CATALOGUE.md`). A new card whose issuer publishes no identifiable image is not added; the PR names it and why, and an exception needs the owner's decision.
- The PR states what was verified and at which level — fixture replay, simulated flow, or real bank — and lists what is still `not_run`.
- Work a change leaves undone ("X is unchanged", "not covered here"; not a check listed as `not_run`) has an open issue, named in the PR, and the report to the owner says it. A sentence in the PR alone is a review finding (owner 2026-12-29: the wallet's rebrand left the Plaid page behind, #1580 said so, and the owner found it on a phone).
- A change to the logo, the colours or the name goes through every row of `docs/UI.md`, "Brand surfaces".
- Merged is not live. The PWA deploys itself; a change under `gateway/`, or to code the gateway bundles, needs a gateway deploy (`docs/GATEWAY.md`). A visible change to either is done once it has been seen on the live page; the connector and the product site wait for the owner's go-ahead, and the report says so.
- No private data in the diff (see below). `scripts/audit-release.py` must still pass.

## Honesty about evidence

A passing build, test or replay is not real bank acceptance. Never mark acceptance records `passed` without a real observation, never fill missing amounts with zero, never guess a year for a yearless date (the wallet's one rule is the year nearest the day it was read, shown as inferred; collection and acceptance never add one), never assign one rewards total to several cards without pool evidence. Report failures and gaps plainly.

## Data and security boundaries

- Bank access is read-only, except adding a card-linked offer the user chose (owner approved 2026-12-18, #1226): one `add_offer` verb on the bank page the user is signed in to, started by the user's tap (one offer, or "add all" for one card after a confirm), paced, verified by a re-read, and recorded in a local action log. Still forbidden: payments, transfers, redemptions, removing an offer, settings changes, card or account changes, any other write, and adding offers automatically without a tap (#1234 needs a second owner approval). Reading the list of card-linked offers a bank shows is allowed (#1113). Offer details sync only under the `PRIVACY.md` sync allow-list (#1121). The owner performs logins, passcodes and device confirmations; never read or store passwords, cookies, one-time codes or full card numbers.
- Never commit or upload: `public/data.json`, `.env*` (except `.env.example`), `.debug/`, `release/`, `dist/`, ZIPs, runtime exports, real bank snapshots or screenshots, or absolute personal paths.
- The owner's older private source tree and its git history must never be merged, pushed or referenced as an ancestor here. Port changes as reviewed patches only.
