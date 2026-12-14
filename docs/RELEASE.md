# Cardybara alpha release

**Version (owner decision 2026-12-13, #1137):** one number for the whole product, `MAJOR.MINOR.BUILD`, e.g. `1.0.569`. `MAJOR.MINOR` is `release.json` `version`, set by hand and changed only for a big product change. `BUILD` is automatic: the number of commits reachable from the built commit (`git rev-list --count HEAD`), so every squash merge to `main` adds one, nobody bumps anything and parallel PRs never conflict on a version file. `scripts/version.mjs` is the one rule, used by Vite and by the Python release scripts; `npm run product-version` prints it for the current checkout. `CARDYBARA_BUILD_NUMBER` (digits) overrides the count; without git the build number is 0, so a build never fails for lack of git. A shallow clone would count too few commits, so the connector package and every Vite build refuse one unless the override is set: CI checkouts that build use `fetch-depth: 0`. The PWA and the connector built from the same commit carry the same version: the PWA's About view and release notes show it, and the connector's manifest `version` is it (no separate `version_name`; `1.0.x` is an upgrade over the old `0.2.0`). "Beta" is the `channel` and is said in words, never in the version. `package.json`'s `version` is not the product version. The web build's short commit is still what the gateway and ops read. The release builder packages the standalone wallet, an empty seed of the active banks and locally bundled code. It excludes local data, credentials, personal runtime evidence, source maps and archived ZIPs. ZIP entries have stable ordering/timestamps and per-file checksums.

The standalone build has no ordinary-website bridge content script and no required loopback host access. Bank hosts remain declared; model/loopback hosts are optional. Optional local model requests require the user to configure/consent to that connection. No developer model credentials are provided. The hosted service (`GATEWAY_ORIGIN`, docs/GATEWAY.md) is the default for new users; a package is only useful to beta testers once that gateway is deployed with its provider key set.

## Channels

The PWA is the product and the only interface; the Chrome extension is a headless connector that feeds it (owner decision 2026-12-13, #1112, replacing "one source, two channels" of 2026-11-16). The rules, including where the web build deploys, PR previews, red lines and data-format versions, are in `CLAUDE.md`, "One product, one connector". Target state: until #1119 and #1120 merge, the extension ZIP still contains the wallet and the gated flow below still accepts it as such.

- **Web (PWA), the release:** continuous deployment to the Pages project `cardybara-app`. A PR from a branch of this repository gets a preview; a `main` commit deploys to production once its build, web checks and mobile E2E jobs are green on that commit. No tag, release note bump or owner step. A bad deploy is rolled back by redeploying the previous green commit, except one that changed the stored data format, which is fixed forward. The web build loads no bank pages (its bank data comes from the user's connector through account sync, or from Plaid-linked US credit cards through the gateway, `PLAID_PLAN.md`), so the bank acceptance below does not apply to it.
- **Connector (extension):** the gated flow below. Nothing reaches a tester before a tag and the owner's exact-artifact acceptance. After #1120 this acceptance covers install, permissions, one read started from the PWA, restart and upgrade, not a wallet inside the extension.
- **Product site** (`site/`, project `cardybara`): unchanged, manual deploy, production needs the owner's go-ahead.


## iPhone Home Screen device check

Owner-run checklist for the phone steps of the #577 epic. Agents cannot do these (they need the real iPhone and a signed-in extension); an agent only writes and maintains the steps. Nothing here is marked passed until the owner records it. Keep every value out of GitHub (see the record template below).

1. **Install and sign in** (#878, #816). Desktop extension signed in, sync on. Open the web address from the extension's "use on phone" entry on the iPhone, add it to the Home Screen, open it from the icon, and sign in from the first-launch screen. Pass: the Home Screen app opens full screen and reaches the wallet after sign-in, with no visit to the browser.
2. **Same wallet as desktop** (#577). After one sync, the phone shows the same cards and the same readings with their read dates as the desktop, with no Settings visit. Pass: card list, readings and read dates match.
3. **Reminders and icon badge** (#791). Turn reminders on in the Home Screen app, allow notifications, and send "test notification". Pass: the test notification arrives, and the icon badge count equals the number of bills still to pay.
4. **Bank app link per bank** (#582, #758). For each bank below, open a card detail: with the bank app installed the button opens the app; with the app not installed it opens the bank website (sign-in page). Pass: both cases behave as stated for every bank listed.
5. **Plaid Link with an OAuth bank** (#862). Run one Plaid Link flow with an OAuth bank from the Home Screen app. Record whether the return comes back into the Home Screen app or opens Safari, and whether the message shown matches the one #862 added.
6. **Save the credit calendar from the Home Screen app** (#1111). In the Home Screen app, export the credit calendar. Pass: the share sheet or a calendar import opens and the events appear in the iPhone calendar.

Banks for step 4, kept in step with `src/bankAppLinks.js` (`tests/iphone-device-check-doc.test.mjs` fails when a bank with an app link is missing here or one listed here has none):

<!-- bank-app-links:start -->
- Chase
- Citi US
- Wells Fargo
- Bilt
- Barclays
<!-- bank-app-links:end -->

### Record template

Paste this into the epic comment, one line per step:

```
iPhone Home Screen device check
iOS version: <version>
1 install and sign in (#878, #816): pass | fail | not_run - <one-line note>
2 same wallet as desktop (#577): pass | fail | not_run - <note>
3 reminders and badge (#791): pass | fail | not_run - <note>
4 bank app link (#582, #758): pass | fail | not_run - <note; per bank only the bank name and installed / not installed>
5 Plaid OAuth return (#862): pass | fail | not_run - <returned to Home Screen app | opened Safari>
6 save the credit calendar (#1111): pass | fail | not_run - <note>
```

Never put in GitHub: amounts, card tails, card names or which cards are held, screenshots of the wallet or a bank, emails, or account identifiers.

## Web rollback

The web channel is deployed by `.github/workflows/web-deploy.yml` (`tests/web-deploy-workflow.test.mjs` guards its red lines). To roll back a bad deploy, redeploy the previous green commit: open the workflow's last green `main` run for that commit and re-run its `Deploy production` job (or revert the bad commit on `main`, whose own green run then deploys). The Pages project keeps earlier deployments, but do not use its dashboard rollback as the routine path, so that the live build always matches a commit that passed the gates. A deploy that changed the stored data format is never rolled back: older builds would read newer data. It is fixed forward with a new commit (CLAUDE.md, "One product, one connector").

The workflow uses the Pages project `cardybara-app` and the `web` environment's `CLOUDFLARE_API_TOKEN` (Pages: Edit only) and `CLOUDFLARE_ACCOUNT_ID`. A production job fails if either secret is missing. Preview jobs skip deployment when either is missing. After a production deployment, the job checks that the homepage at `cardybara.dev` references the built JavaScript entry bundle and serves that bundle with the expected SHA-256.

### Web alert: undeployed

The daily heartbeat (`.github/workflows/ops-heartbeat.yml`, `scripts/ops-heartbeat.mjs`, #1030) opens `Web alert: undeployed` (labels `agent-incident` and `P1`) when a commit on `main` older than 6 hours (`WEB_THRESHOLD_HOURS`) is newer than the newest commit with a successful `Deploy production` job in a push run of `web-deploy.yml`. It comments on the open incident at most once a day, and comments "Healthy again" and closes it once every commit older than 6 hours is in a successful deploy. Each listed commit shows its run's conclusion and URL, or `no workflow run`. It reads only GitHub's API; it does not request the live site. Being daily, it can report a stopped deploy up to about 30 hours after the merge.

When it fires:
- `no workflow run`, or a failed run with no jobs: check that `web-deploy.yml` is valid and enabled in the Actions tab.
- A failed run: open it and read the failed job. Red `Build web` or `Web checks and mobile E2E` is fixed on `main`; a `Deploy production` failure is usually the `web` environment's secrets or Cloudflare, and the job can be re-run once fixed.
- A bad build that is already live is rolled back as above. A rollback by re-running an older job does not raise this alert.

## Connector id and the PWA bridge (#1114)

The PWA at `https://cardybara.dev` talks to the installed connector over Chrome's `externally_connectable`; the manifest lists that origin only (the local dev build adds loopback). The PWA must know the connector's extension id, and an unpacked extension's id comes from its folder unless the manifest has a `key`. `release.json`'s optional `connectorKey` is that key: the public key, base64 DER (SubjectPublicKeyInfo). `scripts/build-release.py` writes it into the package manifest and `npm run build:web` derives the same id from it (`scripts/connector-id.mjs`). Without it the package keeps a folder-derived id and the deployed PWA offers no bank collection (the capability is absent, not faked). **Set on 2026-12-13 (owner's go-ahead):** a key pair generated on the owner's machine for the unpacked beta package; its extension id is `jbbnbkapgbaipkaekaaplficcjopjagj`, and the private half stays on that machine, outside the repository (an unpacked install never needs it). The key reaches testers only with the next tagged connector package; a tester who replaces an older unpacked package with it gets this new id, so a wallet kept only in the old extension's storage must be moved first (#1118). A Chrome Web Store listing would assign its own id and replace this key. How a key is chosen: for a Chrome Web Store item, the item's public key from the developer dashboard; otherwise a key pair the owner generates and keeps (`openssl genrsa -out connector.pem 2048`, then `openssl rsa -in connector.pem -pubout -outform DER | base64 | tr -d '\n'`). Only the public half goes into `release.json`. `check:release-package` fails if the manifest's key differs from `release.json` or `externally_connectable` lists anything but the PWA origin.

## Friends beta (scoped build)

`release.json` sets the beta: `channel: "beta"`, `banks: ["Chase","Amex US"]` and `notes` (the file packaged as `RELEASE-NOTES.txt`). The release builder writes `banks` into `build-scope.js` in the package and Vite bakes the same list into the wallet bundle (`scripts/build-scope.mjs`), so the package offers only those banks: the wallet, popup and collector panel list no other bank, and the worker's protocol refuses to start or turn on one (`bank_not_offered`). The other adapters stay in the code; source, tests and an unscoped `release.json` keep every bank. Manual add still offers every catalogue card and says that live reading covers only the beta banks. The dev extension follows `release.json` too, so it matches the package byte for byte; `CARDYBARA_ALL_BANKS=1 npm run build:dev-extension` (or `npm run dev`) keeps every bank for bank work, and `build-release.py` refuses to package with that variable set. The package audit checks the packaged scope against `release.json` and the wallet bundle. Testers follow `docs/BETA-INSTALL.md`; the user-facing notes are the `notes` file (`docs/release-notes/beta-1.md`, titled by channel, not by version) and the in-extension page 关于这个版本 (`src/ReleaseNotes.jsx`).

### Beta checklist

Required checks — Claude runs these and reports them on the release PR:
- [ ] `npm run check:release` passes locally on the commit to be tagged, and CI `Verify and package` and `E2E` are green on it (E2E covers install, Chase connect and read, Citi US connect and read on the synthetic Citi page, manual card, hosted chat with no invite code).
- [ ] The package from that CI run has `build-scope.js` = `["Chase","Amex US"]` (the package audit fails otherwise) and its manifest says Beta.
- [ ] Hosted gateway deployed with its provider key set and caps configured (`docs/GATEWAY.md`; #208, #210). No invite codes since 2026-11-16.
- [ ] Release notes and the About page re-checked against `main`: the "Before tagging" list in the notes is cleared (#210 cloud agent, #195 common cards, #196 problem report — update the notes for each that merged, or keep it listed as not in this beta).
- [ ] `docs/BETA-INSTALL.md` matches the build (button names, the problem-report route once #196 lands).

Owner-only steps — never done by Claude:
- [ ] **Tag** the commit `v<version>`, where `<version>` is `npm run product-version` on a full checkout of that commit (e.g. `v1.0.569`); CI refuses a tag that differs and builds the draft prerelease from it. Acceptance and promotion find the tag from the version in the candidate ZIP's manifest.
- [ ] **Installed-package acceptance on Chase and Amex US** with the exact draft ZIP in a fresh Chrome profile (`scripts/new-acceptance.mjs` creates a report with only those two banks, read from the ZIP's scope; `scripts/acceptance.mjs` holds the candidate to them): install, empty first launch, manual add, discovery, every card's billing fields and MR/UR read back, restart, export, cancel, expired login, upgrade; plus a real hosted chat with an invite code.
- [ ] Bank logins and device confirmations during acceptance.
- [ ] Publishing the prerelease and sending the download link to testers. A beta is not a Chrome Web Store submission.

## Release flow

1. Pull request → source/history audit → tests/evals → build → package audit → downloadable Actions artifact.
2. Merge main after checks pass.
3. Push the tag `v<product version>` of the commit to release (`npm run product-version` at that commit).
4. CI creates a draft prerelease from the exact verified artifact.
5. Unpack that exact ZIP in a fresh Chrome profile. Do not import the owner's backup. Run the acceptance matrix below. A failed/pending item blocks promotion.
6. Chrome Web Store upload/review/publishing is a separate manual process. Store API credentials have not been requested or configured.

## E2E on the packaged extension

CI runs the steps of `npm run check:release` and `npm run test:collector-chrome` as parallel jobs; `Verify and package` is the final job that passes only when all of them did (`tests/ci-coverage.test.mjs` fails if a step is run by no job). Measured when the split landed (pull-request run 43148524335): about 4 minutes from start to the final job, set by the longest part (the agent tests, about 4 minutes; unit tests about 2.5 minutes; collector in Chrome about 3 minutes; build about 30 seconds and then E2E about 1 minute 45 seconds), against about 12 minutes when the same steps ran in a row (run 43124674636). The `E2E` CI job runs after the `Build and package` job on every pull request and push. It downloads that job's `cardybara-extension` artifact, checks it against `SHA256SUMS`, and runs `scripts/e2e-extension.mjs` on the exact ZIP without rebuilding: install in a clean headless Chrome profile, open the empty wallet, connect Chase, see needs-login, sign in on the synthetic page, let the reading guide read automatically, and check the fields read back while a minimum the page does not show stays unknown. Due dates are billing items rather than record fields and are not covered by this overview read yet. `secure.chase.com` reaches a local HTTPS server that answers with `tests/fixtures/synthetic-bank.html` through Chrome launch options only (`--host-rules`, a certificate pin for a throwaway key); every other host fails to resolve, and the package is not changed. A second step breaks copies of the same package (no service worker, no bank host permission, a worker that does not start, no reading guide, a reader that does nothing) and fails unless each fails for its expected reason. A third step (`--cards`) continues from the main path in the wallet: it adds a card by hand by picking a catalogue product with an anniversary credit, enters a synthetic annual fee date, checks that the credit gets the card-year cycle from that date, edits the card's name and fee date, corrects the name of a card the bank page showed and resets it to the bank's value, then removes the manual card; its negative control enters a fee date that does not exist, so the card is never saved, and must fail. On failure the job uploads `e2e-output` with the log and screenshots of the wallet and the synthetic page. No secrets are used, so fork pull requests run it too.

An extended set runs nightly on `main` (schedule), on manual runs and on every `v*` tag, where the draft release now waits for the whole `E2E` job: after the main path, Chrome is closed and started again on the same profile, and the same extension must come back with its records and the read balance on the wallet, without contacting the bank again (`npm run test:e2e-extended` locally). An extension installed over the debugging pipe lasts for one browser session only, so the harness installs the same unpacked directory again after the restart; Chrome derives an unpacked extension's id from its path, and the test fails unless the id and the profile's extension storage are the same. A control deletes the profile's extension storage while Chrome is closed and must fail. Because the extension is installed again, this exercises `runtime.onInstalled` rather than the `runtime.onStartup` path of an already-registered extension; it does not replace the full browser restart in the exact-artifact acceptance. The set also covers an expired login (`--expired-login`): after the main path, the synthetic bank's sign-in is cleared from every open bank page and the page reloads to its sign-in form, as a timed-out bank session does; the user refreshes Chase from the wallet, the run must stop at needs-login with the earlier records unchanged when it gets there and again just before the sign-in, while the wallet keeps showing the earlier balance; after signing in again the same run must end `updated` with fresh capture times and the same values and show them on the wallet. The test fails if there was no open bank page to expire, and `--restart` and `--expired-login` run separately. A control runs the same check without expiring the session and must fail. The set also covers cancellation (`--cancel`), along the two ways a user stops a reading. First, with the signed-in bank tab closed and the synthetic bank holding its page, the user refreshes all banks and presses 停止本轮刷新 on the wallet while the page is still loading: the run and the Chase job must end `cancelled` with the earlier records unchanged and the earlier balance still shown, and the job must not come back to life once the held page is released and loads. Second, a Chase refresh waits at needs-login (the run is already finished; only the bank page's guide can still read) and the user presses 停止 on the guide: the job must end `cancelled`, the wallet must show it, and signing in afterwards must not read anything or change the records. Two controls each leave out one of the stops and must fail. The set also covers the assistant chat UI with a scripted model (`--chat`): `api.deepseek.com` reaches a scripted synthetic provider on the same local server (by `--host-rules` and the same pinned certificate). The user pastes a made-up test-only key in settings and presses 保存密钥 with real mouse events; headless Chrome cannot answer the extension's host-permission prompt, so the harness first allows the provider host on the extension's details page (Site access: on specific sites, add `api.deepseek.com`, through `chrome://extensions`), which lets the save button's own `permissions.request` resolve without a prompt, and afterwards sets site access back to all sites and checks the bank and provider host permissions. The key must be saved after one key check against the provider, shown masked only, and the chat must show the scripted answer after a `list_cards` tool round; every provider request must carry the saved key, and no balance or card tail read from the synthetic bank may appear in anything sent to the model. The prompt itself is not exercised. Two controls must fail: a key the provider rejects is never saved, and a model that never gives its answer leaves the chat in its error state. The own-key path is developer-only: the harness first sets the `cardybara-dev-own-key` storage flag from the service worker, as a developer would from DevTools. A hosted variant (`--chat --hosted`) leaves the flag unset and sets nothing up: settings must show the hosted service ready out of the box with no code or key field, no own-key offer and no bank parsing, no credential stored and no host permission for the gateway; the gateway host (`GATEWAY_ORIGIN`) reaches the gateway's own code (`gateway/src/gateway.js` on in-memory bindings), which forwards to the same scripted provider with its own made-up key; every gateway request must carry the extension origin and no Authorization header, every provider request must come through the gateway with the gateway's key, and the gateway log must carry no body, key, code or client id. Its control must fail: a client with a daily cap of one cannot finish a two-step chat. The set also covers an upgrade from the previous package (`--upgrade-from <dir>`, `npm run test:e2e-upgrade` locally): `scripts/build-previous-package.sh` builds the newest earlier `v*` release tag from source, or the first parent of the tested commit while no earlier release exists. The main path runs on that previous package; Chrome is closed, the tested package replaces the previous one in the same directory (so the extension id stays the same), and Chrome starts again on the same profile. The extension must then serve the tested package's manifest, wallet page and service worker byte for byte, keep its records and discovered cards, show the read balance and not contact the bank. When the two packages are identical the log says so, and the check only proves the records survive reinstalling. Like the restart check, the reinstall exercises `runtime.onInstalled`; it does not replace the real upgrade in the exact-artifact acceptance. Two controls must fail: extension storage deleted during the upgrade, and a tested package that never replaces a (deliberately different) previous one. `--restart`, `--expired-login`, `--cancel`, `--chat` and `--upgrade-from` run separately.

Locally: `npm run build:release && npm run test:e2e` (Chrome and `openssl` required; `--out <dir>` keeps artefacts, default `.debug/e2e`). The synthetic bank answers at once, which covers the first-load race fixed in stl00/Cardybara#123; `CARDYBARA_E2E_BANK_DELAY_MS=<ms>` adds latency.

`E2E` becomes a required check on `main` once it has been stable, which is a branch-protection change for the owner; #47 stays open until the owner makes it.

## Current public-release blockers

- Real Chrome acceptance of the new empty-wallet onboarding and bank discovery, without an existing owner's backup.
- A standalone AI experience without the developer's local service, with a clear user-owned credential or hosted-account flow.
- Per-bank/product testing beyond the owner's narrow HK Amex and Chase observations.
- Final publisher identity/contact, store listing screenshots, privacy declarations, and reviewer test instructions. Never supply real bank credentials to reviewers.
- Store review has not been performed. CI installs the package in Chrome only against a synthetic bank (below), which is not bank acceptance.

This ZIP is an internal-testing alpha, not a claim that all features, banks, or store requirements are complete. The current cumulative Credit ledger is not a per-voucher redemption ledger. Public eligibility never proves enrollment, usage, reimbursement or a fee waiver.

## Exact-artifact acceptance gate

Create a private pending report with `node scripts/new-acceptance.mjs release/CANDIDATE.zip release/acceptance.private.json`. This command never marks a test passed, and leaves every environment answer and the runtime build empty for the tester to fill in from what they observed. Keep screenshots and actual financial values out of public CI artifacts and Git history.

Required real-Chrome journeys: installation; empty first launch; manual card addition; bank-page discovery; observed field readback; full browser restart with records retained; export/recovery using only the newly created test wallet; cancellation; expired-login recovery; upgrade without lost records. A full browser restart cannot be replaced by reloading a tab. An empty-wallet seed, mocked Chrome APIs or a localhost frontend cannot prove extension installation.

MVP regions: Amex US, Amex HK, Chase, Bank of America, HSBC HK, Standard Chartered HK and Citi US. Amex Canada is archived and not part of acceptance. Citi US stays required, so the gate stays closed until it is really accepted.

For each region, verify every card's balance, statement amount, minimum and payment date against the bank page, plus its Membership Rewards or Ultimate Rewards if it has one, including the actual collection time and executing worker build. An explicit bank statement that a payment is not due may satisfy the minimum and due date, not the balance or statement amount, with its recorded reason. Other rewards programmes are not collected in this version: record `status: "not_collected"` with the programme name and a reason. At Amex the name must be a listed brand, as in the wallet. Neither can stand in for a required programme. Missing data and yearless dates are not completed acceptance: an observed due date records `date` as YYYY-MM-DD and `yearEvidence`, the date text as printed on the bank page, which must contain that year.

Run the frozen held-out assistant eval on a clean checkout of the release tag: `node scripts/eval-holdout.mjs CANDIDATE.zip PRIVATE-REPORT.json`. It refuses local changes, a commit other than the tag's, or a ZIP with another build, and records `heldOutEval` with its source commit in the report; acceptance and promotion check that commit against the tag. The cases are never used for development; see `evals/holdout/README.md`.

Record the live assistant eval (#302): the daily `Live assistant eval` workflow runs the real model on `main`. For a release, the owner triggers it by hand on `main` at the tag's commit (the existing per-run cost cap applies; no new spend or service), then `node scripts/record-live-eval.mjs PRIVATE-REPORT.json [RUN-ID]` writes `liveEval: {runId, headSha, conclusion, finishedAt}` from the GitHub run metadata. The script reads only run metadata through `gh`; it uses no key and makes no model call. Acceptance fails closed unless that run succeeded, ran on the release tag's commit, finished within seven days, and no `live-eval-regression` issue is open. Promotion re-reads the run and the issue list from GitHub, as it does the tag commit.

`node scripts/acceptance.mjs CANDIDATE.zip PRIVATE-REPORT.json RUNTIME-BUILD` fails closed on a pending case, a held-out assistant eval that did not run on this candidate or fell below its pass rate, a live assistant eval that is missing, failed, stale or on another commit (or an open `live-eval-regression` issue), old worker, old/mismatched artifact, imported owner backup, developer-service dependency or missing bank acceptance. After it passes, `node scripts/promote-release.mjs CANDIDATE.zip PRIVATE-REPORT.json --publish` reads the expected build from `build-info.js` inside the ZIP rather than the checkout, and additionally compares the GitHub draft asset's SHA-256 before publishing. These checks validate the evidence record; a tester must truthfully observe the real browser and bank results. GitHub owners can bypass local tooling, so the documented review gate remains mandatory.

Billing for every card, and Membership Rewards and Ultimate Rewards, are the required MVP path. AI is optional and must be clearly marked as requiring separate user configuration; it must not block manual setup or rule-based bank collection. Store submission still needs its own review.

## Recovery and data boundaries

Export through the wallet before changing installations; browser origins and extension IDs have separate storage. Keep exports private. No recovery is guaranteed after uninstalling an extension without a backup. Existing local development history is separate from this repository's clean public initial history.

Official process references:
- https://developer.chrome.com/docs/webstore/prepare
- https://developer.chrome.com/docs/webstore/publish
- https://developer.chrome.com/docs/webstore/program-policies/user-data-faq
- https://docs.github.com/en/actions/reference/security/secure-use
