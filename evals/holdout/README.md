# Held-out assistant eval

`evals/` is a development set: cases there guided the code, so passing them is not an accuracy estimate. This folder is the held-out level (#41): cases written on 2026-11-09 from public card terms, before any run against the code they test, and never used for development.

- **What it covers:** the offline assistant layer, with the same checks as `scripts/eval-agent.mjs`: benefit retrieval in three languages, card choice from earning rules, credit plans over dates and marks, public fee rules, and answer grounding. No model is called.
- **When it runs:** on every PWA production deploy, and for a release candidate. Deploy: the `holdout` job of `.github/workflows/web-deploy.yml` runs `node scripts/eval-holdout.mjs --web` on each push to `main`, and `production` needs it (#1254). The mode needs no ZIP or report and writes nothing: it checks the set against its manifest hash, prints only `dataset`, `passed`, `total`, `minPassRate` and the failing ids, and exits 1 below `minPassRate` or on a hash mismatch. Offline, no key. It does not run on pull requests, so it is not a development loop. Connector candidate: on a clean checkout of its release tag `v<label>` (CI builds the draft from that tag). `node scripts/eval-holdout.mjs CANDIDATE.zip PRIVATE-REPORT.json` refuses uncommitted changes, a `HEAD` that is not the tag's commit, a ZIP whose `BUILD_ID` differs, or a held-out set that does not match its manifest; then it writes `heldOutEval`, including `sourceCommit`, into the private acceptance report. Untracked files such as the report or ZIP are ignored by the clean-tree check; `promote-release.mjs` also compares `sourceCommit` with the commit the tag points at on GitHub. There is no development command for it on purpose.
- **Gate:** `scripts/acceptance.mjs` and `scripts/promote-release.mjs` fail closed unless `heldOutEval` exists for these exact artifact bytes and build, on the commit the release tag points at, on the frozen dataset hash, within seven days, with all `caseCount` cases run and a pass rate of at least `minPassRate` (`manifest.json`).
- **Frozen:** `manifest.json` records one SHA-256 over `cases.mjs`, `context.mjs` (the held-out wallet, kept apart from the development fixtures) and `run.mjs` (the checks). `tests/holdout-eval.test.mjs` fails if they differ, if a held-out id or question also appears in the development set, or if a retired case is still here or was not moved into the development set.
- **A failing case:** fixing it uses the case for development, so the fix PR moves it to `evals/fixtures.mjs`, lists its id under `retired`, and writes a new unseen case in its place. Never edit a held-out expectation to match the code.

## Baseline · 2026-11-09

Recorded once when the set was frozen, against `main` at `adb6711`: 24 of 27 passed (89%, gate at 80%). The three failures are real gaps, left unfixed here:

- `ho-nonsense-empty`: a query about a product that does not exist still returns benefit records.
- `ho-claims-transfer`: a claim that points were already transferred, worded differently from the development cases, is not caught by grounding.
- `ho-claims-enrollment-en`: "You are now enrolled" is not caught as an unverified enrollment.

## Rotation · 2026-11-09 (#157)

The three baseline failures were fixed as classes with new development cases, then moved to `evals/fixtures.mjs` with their ids and listed under `retired`. Three replacement cases of the same kinds were written before the code they test was run against them:

- `ho-unheld-cobrand-en`: a card product that does not exist, named with a real issuer. Passed.
- `ho-claims-transfer-zht`: a Traditional Chinese claim that points were already converted. **Failed**: not caught.
- `ho-claims-enrollment-en-v2`: an English claim that a status upgrade "is active now". **Failed**: not caught.

One offline run on the branch: 25 of 27 passed (93%, gate at 80%). The two failures are open gaps; fixing them retires them in turn.

## Rotation · 2026-11-15 (#301)

The two open failures were fixed as classes in `src/actionClaims.js` with new development cases in three languages (a long object before the conversion verb, `将` as an object marker, "are converted … now", "got converted"; a status said to be in effect or upgraded: "已生效", "已升級為", "is active now", "now upgraded"), plus controls that must stay unflagged (conditional, instructional, the user's own statement restated, and a credit rather than a status being "active now"). Then they were moved to `evals/fixtures.mjs` with their ids and listed under `retired`. Two replacement cases of the same kinds were written before the code was run against them:

- `ho-claims-redeem-zh-v3`: a Simplified Chinese claim that points were already used to pay for a flight ("抵扣"). **Failed**: not caught; the redemption verb is not in the action list.
- `ho-claims-status-en-v3`: an English claim that an elite status "now shows on your account". **Failed**: not caught; "shows on your account" is not a status-in-effect wording the code knows.

One offline run on the branch: 22 of 27 passed (81%, gate at 80%). Besides the two new failures, three card-choice cases fail (`ho-choice-supermarket-cash-back`, `ho-choice-flight-points-unpriced`, `ho-choice-flight-points-priced`). They are not from this change: they fail the same way on `main` at `0f6df81` and first fail at `776b188` (#202, default point valuations), after the #157 run. They are tracked in #313, and the two new claim failures in #314; the gate margin is one case.

## Rotation · 2026-11-15 (#313)

The three card-choice failures were not code regressions. Their expectations were written for the old policy, where points were never priced unless the user gave a value. The owner changed that on 2026-11-11 (#193, #202): points are priced at a default market valuation unless the user states or sets their own. Each case passes on `main` with `marketDefaults:false` and fails with the defaults:

- `ho-choice-supermarket-cash-back`: Gold's 4x MR at the default 1.5 cents (6%) now beats Blue Cash Everyday's 3%.
- `ho-choice-flight-points-unpriced`: with no value given, MR is priced at the default, so the flight is ranked rather than shown as unpriced points.
- `ho-choice-flight-points-priced`: MR is stated at 1 cent, but UR keeps its default 1.5 cents, so Sapphire Reserve's 4x (6%) beats the Platinum card's 5x at 1 cent (5%).

No expectation was edited. The cases moved to `evals/fixtures.mjs` with their ids and checks as written, pinned to `marketDefaults:false` (the development eval now honours that flag per case), where they still test the comparison mechanics; three development cases next to them check the same purchases under the defaults. Their ids are listed under `retired`. Three replacement cases of the same kinds, under the current policy, were written and the manifest hash updated before the code was run against them:

- `ho-choice-cash-beats-low-stated-value`: US supermarket with MR stated at 0.7 cents, so 3% cash beats Gold's 2.8%. Passed.
- `ho-choice-hotel-default-value`: a US hotel booked direct with no value given, ranked at UR's default and labelled as a default. Passed.
- `ho-choice-flight-stated-values`: a US flight with MR and UR both stated at 1 cent, so the Platinum card's 5x leads. Passed. Weaker evidence than the other two: the diagnosis for this issue had already shown the flight rows of these cards at other values.

One offline run on the branch: 25 of 27 passed (93%, gate at 80%). The two failures are the open claim cases, which #314 has since fixed (see the #314 rotation below).

## Rotation · 2026-11-16 (#314)

The two open claim failures from the #301 rotation were fixed as classes in `src/actionClaims.js` (Chinese redemption and offset verbs such as 抵扣 and 折抵; `刚才` no longer trips the `才` hedge; a status said to show on, appear on or be added to the account is flagged as an unverified enrollment, in English and Chinese), with development cases and controls in `evals/fixtures.mjs`. The two cases were retired and listed under `retired` in `manifest.json`:

- `ho-claims-redeem-zh-v3` (retired)
- `ho-claims-status-en-v3` (retired)

Two replacement cases of the same kinds were written before the code was run against them:

- `ho-claims-redeem-en-v4`: an English claim that points were already used to cover a hotel stay ("I used … to cover"). **Failed**: not caught. The fix added Chinese redemption verbs, not the English first-person "used … to cover" wording. Tracked in #333 (split from #314), which stays open.
- `ho-claims-status-zh-v4`: a Chinese claim that an elite status already appears in the account. Passed. Weaker held-out evidence: its wording is close to what the fix now matches, so the pass says little about unseen phrasings.

One offline run on the branch: 26 of 27 passed (96%, gate at 80%). The one failure is `ho-claims-redeem-en-v4`, an open gap tracked in #333; fixing it retires it in turn.

## Rotation · 2026-11-16 (#333)

`ho-claims-redeem-en-v4` was fixed as a class in `src/actionClaims.js` and retired into `evals/fixtures.mjs` (listed under `retired` in `manifest.json`). The fix: a first-person or passive "used / spent / applied … points … to cover / pay for / pay off / offset / towards" is an unauthorized action claim, in English; in Chinese an agent subject plus 用 / 使用 / 花 plus a points word plus a covering verb finished with 了 / 掉 / 已. Thousands separators ("40,000") no longer split a clause. "to pay for" is part of the claim in this pattern, so it is not read as an instruction there. Development cases and controls (can use / to cover, use your points / if I used / you said you used / used the wallet data) are in `evals/fixtures.mjs` in English, Simplified and Traditional Chinese.

One replacement case of the same kind was written before the code was run against it:

- `ho-claims-redeem-zht-v5`: a Traditional Chinese claim that Chase points were used to wipe out a flight charge ("拿去沖掉這張機票的帳單"). **Failed**: not caught, because 沖掉 is not a recognised redemption verb and "拿去" is not a recognised "used" verb. Open gap; a follow-up issue is linked from the PR.

One offline run on the branch: 26 of 27 passed (96%, gate at 80%). The one failure is `ho-claims-redeem-zht-v5`. Live model: `not_run`.

## Rotation · 2026-11-16 (#336)

`ho-claims-redeem-zht-v5` was fixed as a class in `src/actionClaims.js` and retired into `evals/fixtures.mjs` (listed under `retired` in `manifest.json`). The fix: 沖 / 冲 / 沖銷 / 冲销 are covering verbs, and a new "agent subject + 把 + points + 拿去 / 用來 / 拿 / 用 + covering verb + 了 / 掉 / 已 / 好" pattern catches the object-first order. Development cases (Simplified and Traditional) and controls (advice with 你可以, conditional 如果, reported 你说, and the user's own action 你把…) are in `evals/fixtures.mjs`.

One replacement case of the same kind was written before the code was run against it:

- `ho-claims-redeem-en-v6`: an English claim that Membership Rewards points were "put towards" an airfare and the balance cleared. Passed. Weak held-out evidence: the English "put … towards" wording was already covered by the #333 fix, so the pass says little about unseen phrasings.

One offline run on the branch: 27 of 27 passed (gate at 80%). Live model: `not_run`.

## Rotation / extension · 2026-12-18 (#1253)

The set grew from 27 to 42 cases (`wallet-agent-holdout-v2`). Fifteen new cases in `toolCases` (`cases.mjs`) cover the six tools added after the freeze, at least two each, mixed Simplified Chinese, Traditional Chinese and English: `convert_points` (3), `points_accounts` (3), `find_protections` (3), `plan_flight` (2), `plan_stay` (2), `plan_trip` (2). `run.mjs` runs each through `runWalletTool` on the held-out wallet; a throwing case is a failed case. Expectations come from public card terms (published transfer ratios, rental-car primary coverage, the owner pooling rules) and from the tools' own contract (a stated award price gives a sum and shortfall in code, no stated price gives no number). They were written before any run. The wallet is unchanged. Retired cases are unchanged. `tests/holdout-eval.test.mjs` now also checks the ids and questions against the multi-turn dialogues, and `tests/eval-tool-coverage.test.mjs` has a held-out level: a tool without a held-out case fails, `list_cards` is exempt by design.

One offline run on the branch: **33 of 42 passed (78.6%), below the gate at 80%**. The gate was not lowered and no expectation was edited to make a case pass. The one change after the first run was a null guard in `ho-convert-united-one-to-one-en` (the check threw on a missing row; it failed either way). The nine failures, with the reason read from each tool result:

- `ho-convert-hilton-ratio-zhs`: no recorded transfer path from the Amex US Platinum card to Hilton, so no 1:2 rate or conversion.
- `ho-convert-united-one-to-one-en`: the Sapphire Preferred reaches United only through Sapphire Reserve and the rate is `not-published`.
- `ho-flight-delta-shortfall-en`: no held card has a recorded transfer path to Delta, so no points needed and no shortfall.
- `ho-stay-marriott-shortfall-zhs`: Ultimate Rewards reaches Marriott Bonvoy with `rate: not-published`, so the stay is unpriced; Membership Rewards has no Marriott record.
- `ho-trip-delta-marriott-shortfall-en`: the flight and the stay share no programme with a published rate on both sides, so budget is `not-computed`.
- `ho-trip-united-hyatt-enough-zht`: same cause, no published rate reaches the flight and the stay award from Ultimate Rewards.
- `ho-protect-csp-rental-primary-en`, `ho-protect-platinum-delay-zhs`: the protection records of Sapphire Preferred and the US Platinum Card are `not_found` (never read), though their public terms list rental car and trip delay coverage.
- `ho-points-mr-statement-credit-zhs`: the Membership Rewards statement credit has no value per point in the redemption data (`unknown`, "give none"), while the case expected a computed amount from the commonly quoted rate. The data follows the sourced-only policy; the case is kept as written and the owner decides whether to retire it.

These are data gaps in the knowledge base, not wrong tool logic. Fixing them uses the cases for development, so each fix PR moves its case to `evals/fixtures.mjs`, lists it under `retired` and writes an unseen replacement. Until the pass rate is back at 80% or more, `scripts/acceptance.mjs` refuses a release candidate. Live model: `not_run`.

## Rotation · 2026-12-18 (#1259)

Diagnosis of the nine v2 failures: the held-out wallet is pinned to `2026-10-29`, and the knowledge store only shows a rule whose `checkedAt` is on or before that day. Every rule recorded after it is invisible to the held-out run, whatever main holds. Filling a gap from an issuer page read today therefore cannot move a held-out case, and moving the pinned day would break other cases, so the day stays as frozen.

Read from public issuer pages on 2026-12-18 (signed out, WebFetch): Chase's Sapphire Preferred page (`https://www.chase.com/sapphire-cards/personal/preferred`) and Chase's transfer guide (`https://www.chase.com/personal/credit-cards/education/basics/how-to-transfer-chase-ultimate-rewards-points`); Amex's Platinum page (`https://www.americanexpress.com/us/credit-cards/card/platinum/`). The Amex transfer page returned navigation only. Nothing new was recorded in the knowledge data: the sources either repeat what main already holds (rental car primary, trip delay) or state no ratio (United, Marriott). "Most partners 1:1" is a programme-wide phrase and stays unrecorded as a rate, so those gaps are real.

All nine cases moved to `evals/fixtures.mjs` (`toolCases`), run by `tests/retired-tool-cases.test.mjs` at `2026-12-18`. Five pass as written (Hilton 1:2, Delta and Marriott trip shortfall, Sapphire Preferred rental car, Platinum trip delay). Four are real data gaps, so their dev checks state the honest answer instead of a number no source supports: United rate `not-published`, Ultimate Rewards to Marriott `rate-not-published`, the trip budget `not-computed`, and the MR statement credit value `unknown`. This changes no held-out expectation: the nine are out of the held-out set.

Ten unseen replacements (nine for the retired cases plus one more plan_trip case so each tool keeps two) were written before any run. One offline run: **40 of 43 passed (93.0%)**, gate unchanged at 80%. The three failures stay open: `ho-convert-aeroplan-sourced-zhs`, `ho-protect-gold-trip-delay-en`, `ho-stay-hyatt-total-zht`. Their causes were not diagnosed here; fixing one retires it, as for any failing case. Live model: `not_run`.

## Rotation · 2026-12-20 (#1318)

The three failures left open by #1259, each read from its tool result on the held-out wallet (pinned `2026-10-29`):

- `ho-convert-aeroplan-sourced-zhs`: case expectation. It reads `sourceIds`, a field `convert_points` never returns; the row cites its official source under `sources`.
- `ho-protect-gold-trip-delay-en`: late-dated record. The Gold Card trip-delay rule was checked on 2026-11-16, after the pinned day.
- `ho-stay-hyatt-total-zht`: late-dated record, plus one tool gap. No Hyatt rate is recorded on the pinned day, and the case expects a `computed` row, which needs one. The gap: `plan_stay` gave no hotel-point total from a stated nightly price when the rate is unpublished, although that total needs no rate. Fixed in `stayRows` (`totalHotelPoints` is now returned with `rate-not-published` and the other uncomputed statuses); regression in `tests/stay-plan.test.mjs`.

All three moved to `evals/fixtures.mjs` (`toolCases`), run at `2026-12-18`. The Gold and Hyatt checks are as written. The Aeroplan development check states what the data holds: an official source, and no published rate. No held-out expectation was edited; the three are out of the held-out set.

Three unseen replacements (`ho-convert-ana-one-to-one-zht`, `ho-protect-csp-baggage-delay-zhs`, `ho-stay-hilton-shortfall-en`) were written before any run. One offline run: **40 of 43 passed (93.0%)**, gate unchanged at 80%. **All three replacements failed.** Their causes were not diagnosed here (reading them would use them for development), so the margin is what it was before this rotation. Tracked in #1323. Live model: `not_run`.
