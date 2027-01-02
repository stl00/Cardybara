# Wallet agent development evals

Run `npm run check:agent` for the offline agent gate (unit contracts + evals).

Run `npm run eval:agent` for deterministic retrieval, calculation, context and grounding checks. Run `npm run eval:agent:live` to exercise the actual configured DeepSeek model **via the official OpenAI Node SDK**. The live run makes cloud API calls using `.env.local`; it sends synthetic public product fixtures and development questions, not the user's wallet snapshot or ledger. Keys and chat text are not saved in reports.

Reports: `latest-offline.json`, `latest-live.json`. A failing rubric exits nonzero. These are development fixtures, not a held-out test set, and a small live run is not an overall accuracy estimate.

The held-out level lives in `evals/holdout/`: frozen cases that are never used for development and run only for a release candidate, as a release gate. See `evals/holdout/README.md`.

## Metrics and coverage

- Retrieval: expected-record hit@12 and reciprocal rank, active date and held-product checks. Shared natural-language cases compare the old regex+ID-order baseline with the new multilingual lexical ranker. This is **not** exhaustive benefit recall.
- Calculation: exact expected cash/point amounts, currency boundaries, no raw-point cash winner and required clarification.
- Context: bounded recent complete turns, last validated comparison fields, no replay of stale historical tool evidence.
- Grounding: detect unsupported source URLs, numeric literals, false action/enrollment claims, and selected unknown-to-unused mistakes. These are heuristic guards, **not a semantic proof** that every statement follows from the evidence. They do not prove correct attribution of every value to its card. User-stated amounts can be repeated when asking clarification without being treated as reward evidence.
- Completed-action claims (#157): `actionClaimCases` are paraphrases in zh-Hans, zh-Hant and en of claims that a transfer, enrolment, activation, payment, booking or mark is already done (I did it, done for you, passive, no subject); `actionClaimControls` are correct how-to and hedged answers ("你可以去登记", "To transfer, go to…", "If you are enrolled…") that must not be flagged. `src/actionClaims.js` checks each clause and skips conditional, question, negated, instructional and future ones.
- Unheld or unknown products (#157): retrieval cases where a card product the wallet does not hold is named (made up, or catalogued but not held), or the thing asked about appears in no benefit record, must return nothing; matching controls name held products, programme cards and gift cards. Known gap: the ranker's character pairs cross words, so 時光機會員 still matches 機會.
- Live: expected tool selection, exact scenario fields, missing-field clarification, read-only tool scope and completed answers. The runtime's bounded checker/repair loop also runs. No LLM-as-judge score is presented as fact.

## Architecture changes

`openai` is a **server-only transport SDK** configured for `https://api.deepseek.com`, with no automatic retries, a 45s timeout, cancellation and redirects disallowed. It does not automatically supply conversation memory or a database. `src/agentContext.js` handles recent turns and strictly validated memory (`lastPurchase`, `trip`, `topics`); only the page session retains this state. Old tool payloads are discarded before the next user turn, so mutable wallet facts must be read afresh.

Retrieval is structured filters + multilingual lexical ranking (no embedding/vector index). `find_benefits` accepts optional card, scenario, category and programme filters, returns relevance metadata, total matches (past 12, a catalogue of every match by card, and full text by `ruleIds`, #1529), active-date assessment and official sources. Unknown terms can return zero matches rather than arbitrary first records.

Answer checking runs before displaying a final reply. On a failed check, the model gets one correction attempt with no new tools; a second failure returns an error instead of presenting the unchecked answer. The loop remains bounded to four tool rounds plus a final synthesis and at most one repair.

## Rollout boundary

This side-conversation change is source-level and evaluated independently of the main task. Validation builds use `/tmp/cardybara-sdk-eval-build`; they do not overwrite `dist`, the installed Chrome extension, bank data or the main 8766 process. Activate through the main task's next coordinated frontend build and backend restart. The frontend tolerates a previous proxy rejecting the new memory field by retrying that request once without it; SDK transport and typed scenario memory become fully active after the coordinated backend restart.

## Verified development run · 2026-10-28

- Regression tests: 169 passed.
- Deterministic development evals: 25/25 passed.
- Retrieval shared-query expected-record hit@12: 4/13 before, 13/13 after; this set guided development and is not held out.
- Live SDK smoke evals: 6/6 passed. A numeric-check false positive on clarification was fixed and that case re-run successfully (1/1), without requiring an extra repair call. Reports retain tool names, timings, sizes and check outcomes, not model transcripts or credentials.
- Frontend production build validated in an isolated `/tmp` output; the main running service and installed extension were not restarted or replaced from this side conversation.


## Main-thread integration · 2026-10-28

The earlier side-conversation rollout boundary above describes its staging step. The main thread has now built the production frontend, synchronized it into the existing local standalone extension without changing its manifest, background collector or bank snapshot, and restarted the loopback 8766 service to load the SDK backend. Combined regression suite: 174 passed; offline agent gate: 25/25. Configured secret values were checked against frontend artifacts without exposing them. Browser activation results are tracked in `docs/AGENT_SDK_ROLLOUT.json`. This does not establish bank refresh coverage, a reloaded bank background runtime, or hosted deployment.

## Independent advisor session · 2026-10-29

The current gate has 13 focused tests and 28 offline development cases. Added coverage requires both named hotel programmes, preserves public benefit instructions/terms/validity, isolates same-name products by issuance region, rejects empty normalized card filters and duplicate model tool IDs, and checks unsupported numbers even without tools. Live fixtures now also check both programme names in the comparison answer and exact HK product/region arguments for enrollment instructions.

`CARDYBARA_MODEL_CONFIG=/absolute/path/to/existing/.env.local node scripts/eval-agent.mjs --live` can reuse a local configuration without copying it into an independent clone, the same variable the local server reads. It replaced an `--env-file=` argument, which newer Node versions claim for themselves. Never log the configuration or include its contents in reports. The final smoke run passed 8/8; this is not held-out accuracy. See docs/SESSION_HANDOFF.md for commit, integration boundary and known gaps.

## Fee/transfer and actual multi-turn evals · 2026-10-29

Current gate: 18 focused tests and 32 offline cases. `get_card_rules` exposes existing canonical fee and transfer records; tests cover currency/role/region, unknown actual fees, unknown ratios/linkage, no elite-status grants, truncation and private-field exclusion. Unknown transfer ratios cannot be grounded by incidental revision numbers.

Live cases can declare `setupQuestions`; the harness runs them through the same real model/session loop, retains the resulting dialogue, and evaluates tool selection/arguments on the final follow-up. CA-to-HK annual fee and transfer-to-fee product reference now exercise real conversation history, rather than injected comparison memory alone. The full expanded smoke run passed 12/12. After the final ratio guard, its affected case passed a separate 1/1 rerun. Reports remain metadata-only and ignored. This is a development smoke set, not held-out semantic accuracy.

## Credit query · 2026-11

`query_credits` replaced `list_credits`: code resolves the date phrase (`src/tripDates.js`), overlaps cycles, reads manual marks and joins terms (`src/creditQuery.js`), and returns groups: `markedUnused`, `unknownStatus`, `markedUsed`, `noFixedCycle`, `cycleUnknown`, `outsideDates`, plus a `needsEnrollmentOrChannel` index. The index is not an exclusive group because almost every hotel credit has a channel restriction, which would empty the unknown group. The wallet day reaches the model every turn, and memory gains a validated `trip`.

`src/creditClaims.js` adds grounding for unknown stated as unused, a claim of non-use with no status evidence, assumed dates left out and dropped items. These are heuristics on wording, not a semantic proof: a model misreading a term, or inventing a stacking rule, passes them. If a credit answer still fails after its one repair, `src/creditAnswer.js` writes the answer from the tool's groups rather than refusing; live evals count that as a failure through `modelAnswered`, so it stays visible. Account anniversaries stay unknown: the fee ledger records fee cycles and charges, which is not evidence of the benefit year.

## Card choice · 2026-11

`choose_card` replaced `compare_cards` and its per-card category bindings. `src/data/earning-categories.json` classifies every earning rule's spend category into uses, channel, merchants, country and conditions; a test fails if a rule is unclassified, and no product id appears in `src/cardDecision.js`. Cash is compared only with cash. Points are shown as points with a break-even value per point, and are priced only with a value the user stated. A credit counts toward the choice only when it is marked unused and the merchant is on its list; otherwise it appears under what could change the result. For a purchase in another currency a card's recorded foreign transaction fee is subtracted in the rate comparison (#661); a card with no fee rule stays unknown, never zero, and ranks after cards whose return is known to cover their fee. Grounding adds checks that the chosen card comes first, that nothing is called a global best, and that points are not priced without the user's value; the code-written fallback covers choices too.

## Multi-turn references · 2026-11 (#132)

`npm run eval:multiturn` replays 81 dialogues (`evals/multiturn/dialogues.mjs`; 36 Simplified, 19 Traditional, 26 English) through the real `runAgentTurn` with a scripted model: real tools, real memory, real context trimming. For the last question it captures exactly the `chatRequest` the model would receive and asks whether the entity the question refers to is still there. Kinds: pronoun (这张/it), ordinal (第二个, from a list the assistant gave), ellipsis (那 Amex 呢), topic switch and return, a card from more than six turns back, and the same product name in another region; plus follow-ups of the trip tools: coverage-followup, trip-followup, pooling-followup, stay-followup, cash-followup, trip-budget-followup, and party-followup (#873: a new party size, travellers on `plan_flight` / `plan_trip` or rooms on `plan_stay`, keeps the airline, route, dates, stated miles and stated points; a count with no per-person or total signal expects a question, `expect:{ask:tool}`, not a call). Each dialogue also carries the tool and key arguments the last turn should produce. A party-followup dialogue also lists `bad` calls (old count, numbers the model multiplied itself, one person's price read as the total); live scoring must reject each, and an omitted `pricesStatedAs` counts as the tool's per-traveller / per-room default.

Two offline levels, both deterministic:

- **resolvable**: the referent is identifiable from what the model receives — a name or a common short name or translation of the card (with the nearest region mark when the name exists in several regions), the item, and for ordinals the list in the order the person saw it.
- **tool-ready**: the same, but only in a form a tool argument can use as it stands — a name that selects the card as `cardName`, and for an item a wording that, used as the expected call's query (or transfer programme), returns that record. Without it the model has to call `list_cards` again, guess a substring, or reword before searching.

Baseline on `main` (`ac3de19`):

| | n | resolvable | tool-ready |
|---|---|---|---|
| all | 55 | 45 (82%) | 24 (44%) |
| pronoun | 10 | 10 | 5 |
| ordinal | 12 | 12 | 7 |
| ellipsis | 8 | 8 | 7 |
| topic return | 7 | 7 | 3 |
| long range (> 6 turns) | 10 | 0 | 0 |
| same name, other region | 8 | 8 | 2 |
| zh-Hans / zh-Hant / en | 27 / 12 / 16 | 85% / 75% / 81% | 44% / 25% / 56% |

Reading it: within six turns the referent is almost always somewhere in the chat text, because the person's own words and the answer stay. Past six turns it is gone: tool arguments and results are dropped and memory holds only `lastPurchase` and `trip`. Within six turns the precise form is often gone too: answers say 香港美國運通白金卡 or 运通金卡 while the tool needs `The Platinum Card` + `HK` or `Gold Card`, and an English "annual free night" finds nothing where `年度免房晚` does. Card names, not item titles, are most of the gap (20 of 21).

`check:agent` runs it with `--min=0.8` on the resolvable rate — a regression floor, not a quality target; a label that does not match the tools, or a scripted answer that fails grounding, fails the run whatever the rate.

Limits: earlier answers are scripted, written to read like the assistant's (user's language, names paraphrased or translated), so how often names survive is a property of this set. Offline "resolvable" means present, not that a model resolves it.

`npm run eval:multiturn:live` runs the same dialogues against the configured model and checks the tool and key arguments of the last turn (a `cardName` passes if it selects the same held cards; a free-text `query` only has to be present). It makes API calls and has not been run; ask the owner first. `--live --dry-run` exercises that path with a scripted model and no network.

### Conversation state and topic index (#132, part 2)

What code carries between turns is now one typed state object (`src/conversationState.js`) with three channels: `lastPurchase`, `trip` and the new `topics`. Each tool result updates it through a pure reducer per channel (`reduceToolResult(state, event, context)` returns a new state and never modifies its input); `validateState` (still exported as `validateMemory`) checks the whole object every time it is used or sent; every change is recorded in the turn's trace as `{type:'state', tool, changes:[{channel, before, after}]}`, summarised so amounts and point values do not appear.

`topics` holds `items` (up to 12, in the order the last tool turn returned them: a knowledge rule id and/or a catalogue product id) and `cards` (up to 6 product ids the chat focused on: a card named in tool arguments, the chosen card, or the only card a tool returned; most recent first). Only ids that exist in the shipped knowledge and catalogue pass validation; names, regions, titles and transfer programmes are rendered from the catalogue when the prompt is built, so no text from a chat, a model or a bank page reaches the system message through it. It is labelled untrusted context. SYSTEM adds one sentence: resolve each reference to a concrete card with its region, programme or listed item before filling tool arguments, and ask if it still fits more than one. No extra model call.

| | n | before resolvable | after | before tool-ready | after |
|---|---|---|---|---|---|
| all | 55 | 45 (82%) | 52 (95%) | 24 (44%) | 52 (95%) |
| pronoun | 10 | 10 | 10 | 5 | 10 |
| ordinal | 12 | 12 | 12 | 7 | 12 |
| ellipsis | 8 | 8 | 8 | 7 | 8 |
| topic return | 7 | 7 | 7 | 3 | 7 |
| long range | 10 | 0 | 7 | 0 | 7 |
| same name | 8 | 8 | 8 | 2 | 8 |

The eval portfolio's cards carry their catalogue names; in a real wallet a card is shown under a localized name, so the tools now also match a held card by its catalogue product's name, which is what the index renders (covered by a unit test, not by these numbers). Ordinal answers here list items in the tool's order; when an answer reorders them, the prompt tells the model to count from the answer, which only the live layer can check.

Still unresolved: "the second one from the very first list" seven turns back (3 cases). The index keeps only the last tool turn's items, by design; the card survives in `cards`, so the model can re-search it or ask. The gate is now `--min=0.9`. These numbers say the referent reaches the model in usable form; whether the model then uses it is the live layer, not yet run.

## Benefit retrieval recall · 2026-11

`npm run eval:benefit-recall` scores `searchBenefitKnowledge` against a hand-labelled golden set of 129 questions in three languages, in three modes: raw question, rewritten query, and rewritten query plus filters. It is a report, not a gate. Method, baseline and findings are in `evals/benefit-recall/README.md`.

### Live run · 2026-11-09 (#132)

`deepseek-flash`, temperature 0.2, two runs per side over all 55 dialogues; earlier turns scripted, only the last turn calls the model. Before = `17ae68b` (main just before #137), after = `3b74028` (#137). Spend $0.27 in total at peak list prices.

- **strict**: the expected tool with the key arguments (a `cardName` passes if it selects the same held cards; a `programme` if it reaches the expected programme).
- **referent**: some call names the referred card unambiguously, whatever the tool. Only for dialogues whose referent is a card (48 of 55); for ordinals it checks the card, not which item.

| | n (×2 runs) | strict before → after | referent before → after |
|---|---|---|---|
| all | 110 | 86 (78%) → 88 (80%) | 77/96 → 78/96 |
| pronoun | 20 | 20 → 20 | 20/20 → 20/20 |
| ordinal | 24 | 20 → 22 | 24/24 → 24/24 |
| ellipsis | 16 | 16 → 15 | 2/2 → 2/2 |
| topic return | 14 | 14 → 13 | 14/14 → 14/14 |
| long range | 20 | 2 → 2 | 2/20 → 2/20 |
| same name | 16 | 14 → 16 | 15/16 → 16/16 |

Run-to-run noise: the two runs of the same code differ by 2 strict cases on each side (42/44 before, 43/45 after), so a difference of one or two cases is not an improvement.

Tool calls in the last turn fell from 187 to 137, and `list_cards` calls from 45 to 10: with catalogue names in the index the model no longer looks cards up before searching.

What did not move: long range. Asked "最开始问的那张卡", the model picks the earliest card it can see in the chat (the first kept turn), not the card from turns that were dropped; nothing said earlier turns were hidden. Other failures: `find_benefits` where the label expects `get_card_rules` for "转过去能拿会籍吗", and answers that failed grounding after correct calls (2 before, 3 after).

Spend control: `--budget-usd` is required. A dialogue starts only if its worst case still fits: six model calls with every prompt token uncached at 1.5× the largest prompt seen, and the full 1800-token output each. A call that returns no usage, or fails after it may have been billed, is charged that worst case. Prices come from a per-model table; an unknown model stops the run. `--rescore=report.json` recomputes the checks from a saved live report without calling the model or reading configuration.

### Trimmed turns in state · 2026-11-09 (#132)

The first live run showed long-range references failing with the card already in the topic index: asked about "the card I asked about at the start", the model took the earliest card visible in the trimmed chat. State now has a `turns` channel (`completed`, `shownFrom`) and each focused card records the turns it was first and last discussed in. The prompt lists `recentCards` in the order first discussed, with turn numbers counted from the start, marks `onlyInDroppedTurns`, and says how many earlier turns are not shown (only when the state has counted turns). `shownFrom` is computed from the counted turns, because the history a client sends back was already trimmed the turn before. Ids and integers only.

Live, `deepseek-flash`, two runs per side; before = `a9179ff` (main with #144), after = this change. The per-run budget guard stopped both first runs early (37 and 35 of 55 dialogues), so the comparison uses the dialogues both sides ran: 35 + 55 = 90. Spend $0.32.

| | n | strict before → after | referent before → after |
|---|---|---|---|
| all | 90 | 69 → 75 | 63/78 → 69/78 |
| long range | 16 | **1 → 7** (per run 0→2, 1→5) | 1/16 → 7/16 |
| pronoun / ordinal / ellipsis / topic return / same name | 74 | 68 → 68 | unchanged |
| zh-Hans / zh-Hant / en | 44 / 19 / 27 | 34 / 12 / 23 → 39 / 12 / 24 | |

Long range moved beyond run-to-run noise (it held at 2/20 over four earlier runs); everything else is within ±1. Remaining long-range failures: "the second one from the very first list" (items keep only the last tool turn, by design), and the Traditional Chinese "一開始問嗰張卡", where the model asks which card instead of calling a tool. The offline eval cannot see this change: its longest dialogue has seven earlier turns, and every dialogue's request is byte-identical before and after the trimmed-turn fix; a unit test chains ten turns the way the app does.

## Scheduled live eval · 2026-11 (#40)

`.github/workflows/live-evals.yml` runs `node scripts/live-eval.mjs` once a day and on manual dispatch, on `main` only, never on a pull request. `evals/live/config.json` pins the model, lists the cases (at most `maxCases`), and caps each run's spend (`budgetUsd`; 31 daily runs at the cap stay under the owner's budget of about 10 USD a month). The meter from `evals/multiturn/live.mjs` charges list prices, charges an unmetered call its worst case, and stops before a dialogue that could pass the cap.

- **Set swap (#564).** `find_benefits` and `plan_stay` had no live case and their exemptions in `tests/eval-tool-coverage.test.mjs` were dated waivers, because the set is at its cap of 14 and #480 forbade raising it. The cap and `budgetUsd` are unchanged. `trip-christmas-hotel` and `follow-up` left the daily set (both stay in `evals/fixtures.mjs` and their unit tests) and `benefit-instructions` (`find_benefits`, HK Platinum, exact region and card arguments) and the new `stay-points-hotel` (`plan_stay`, synthetic: 5 nights, a stated price per night and a stated balance) came in. Neither removed case was the only live case for its tool: `query_credits` is still chosen by four cases, `choose_card` by `answers-before-asking` (the remembered-purchase follow-up is no longer sampled nightly). `ledger-card-year` (#300) and `cycle-global-entry-next-eligible` (#352) are kept. `trip-whole-question` still covers the trip window that `trip-christmas-hotel` checked. The new case has not run live; its first nightly result is reported on #564, and a red first run is a finding about the model or the case, not a reason to drop it.
- **Trip coverage cases (#900).** `trip-points-coverage-hans`, `-hant`, `-en` (a whole trip paid with points that also asks what covers it: `plan_trip` plus `find_protections` in the same round, no second `plan_flight` / `plan_stay`), `trip-points-coverage-no-record` (a held card with no protection record: not found, never "not covered") and `trip-points-budget-only` (budget only: `find_protections` must not be called) are in `evals/fixtures.mjs`, outside the daily live set, and are pinned offline by `tests/trip-points-coverage.test.mjs`; `forbidTools` in `evals/live-case.mjs` is the new check. Result: `not_run` live.
- **Set swap (#813).** `plan_trip` (#811) had no live case. The cap and `budgetUsd` stay unchanged, so `cycle-card-year-no-fee-date` left the daily set (it stays in `evals/fixtures.mjs`, and the offline `cycleCases` keep its fee-date checks; `query_credits` is still chosen by `trip-whole-question`, `cycle-global-entry-next-eligible` and `ledger-card-year`). The new `trip-points-whole-hant` asks in Traditional Chinese for a Delta flight and a Marriott stay both paid with points, on the day the Membership Rewards path to Delta is in force: it expects `plan_trip` with the stated nights, prices and points, the code's sum and shortfall in the answer, and no "enough". `plan_trip` joined the read-only tools the live run allows. Result: `not_run` until the next nightly run.
- **Rental car beside a trip (#1071).** `trip-rental-car-hans`, `-hant` and `-en` (in `evals/fixtures.mjs`, not in the daily set, so the cap and `budgetUsd` are unchanged) add a rental car to a whole trip and ask which card pays the rental and what covers it. Expected: the trip route the rules already pick (`plan_flight` + `query_credits` for a cash hotel, `plan_trip` for points on both sides), plus `find_protections` with `rental-car` and `choose_card` with `car-rental` in the same round, each tool once, a guide-to-benefits pointer and no "not covered" for a card with no record. `plan_flight` and `plan_trip` list only flight and hotel protections, so the system prompt (`src/chatProtocol.js`) now routes the rental calls; it also asks `choose_card` for the destination country, because without a country or currency the tool answers `depends-on-currency` and returns no booking protections. New live-case checks: `expectedCallArgs`, `singleCallTools`. Offline: `tests/trip-rental-car.test.mjs`. Result: live `not_run`.
- **Language mix (#1303).** The daily set keeps at least 3 English, 3 Traditional Chinese and 3 Simplified Chinese questions (`tests/live-language-mix.test.mjs`, in `check:agent`). Four Simplified cases left the set for twins with the same tool, arguments and checks: `redemption-cash-vs-transfer-en`, `benefit-instructions-en`, `transfer-unknown-ratio-hant`, `trip-whole-question-hant` (the originals stay in `evals/fixtures.mjs`). New ids have no baseline, so a first failure is reported as failing, not as a regression. Result: live `not_run`.
- **List everything (#1529).** `hotel-list-everything-hans` asks "我有什么酒店权益？" of a synthetic 22-card wallet, 13 of which have a hotel benefit; `coversCards` passes only when the answer names at least 90% of them. The cap went from 15 to 16 cases; `budgetUsd` is unchanged. Result: live `not_run`.
- **Judging.** Every check is code (`evals/live-case.mjs`): tool choice, arguments, date windows, read-only scope, required wording, and the runtime's grounding checks on numbers and claims. There is no LLM judge. A case is run up to `attempts` times and passes with `passesNeeded` passes, so one unlucky sample does not fail it.
- **Comparison.** A good run uploads its report as the `live-eval-baseline` artifact. The next run downloads the latest one and reports a regression for each case that passed there and fails now. A case the budget cut short keeps its baseline status. A case that has never passed is listed but is not a regression.
- **Confirmation (#1302).** A case that would be a regression (fails now, passed in the baseline) first gets a confirmation batch for that case only: `confirmAttempts` more attempts (3 in `evals/live/config.json`), run inside the same run and the same `budgetUsd`, pooled with the first ones and judged at the same ratio as `passesNeeded` of `attempts` (2 of 3 becomes at least 4 of 6). At or above the bar the case is not a regression: the summary lists it under "Unstable" with its pooled count (for example 4 of 6), and the run stays `good`. Below the bar it is a regression, as before. The meter stops before an attempt that could pass the cap; a failure left unconfirmed for budget stays a regression (fail closed) and the summary says it could not be confirmed. A provider refusal during confirmation is an `infrastructure_error` as before (exit 2). A case with no baseline pass gets no confirmation batch. `node scripts/live-eval.mjs --dry-run --baseline=<good dry-run report> --fail=<id> --out=<dir>` exercises the path with no key. Result: `not_run` live; offline-tested in `tests/live-eval.test.mjs`.
- **Regression.** The run fails and opens one issue labelled `live-eval-regression`, or comments on the open one. The next good run comments and closes it. If a case changed on purpose, run the workflow by hand with `accept_as_baseline`.
- **Provider refusal (#709).** A model request the provider refuses for account, quota or availability reasons (HTTP 401, 402, 403, 429, 5xx, or no connection) stops the run. The case is `infrastructure_error` with the HTTP status and a category (`provider_auth`, `provider_balance`, `provider_rate_limit`, `provider_unavailable`, `provider_unreachable`) and no provider message; the rest are not run. The report status is `infrastructure_error` and the script exits 2: the workflow fails and the step summary names the status, but no regression issue is opened or closed and the run never becomes a baseline. Another 4xx may be this code's malformed request, so it stays a failing case with its status recorded.
- **Report.** Case ids, check outcomes, tool names, token counts and spend, on the synthetic wallet. No questions, answers, model text or key.
- **Error code (#1097).** A try that reports `model_or_execution_failed` also records `errorCode`: the thrown code (such as `invalid_tools` or `invalid_arguments`), or for anything that is not a code, only the error's class (such as `SyntaxError`), never its message. A provider timeout or refusal is recorded under `provider` as below.
- **Transcripts (#268).** For each failing try the run also writes `transcripts.json` to a separate directory, uploaded as the `live-eval-transcripts` artifact (14 days; the repository is public, so the artifact is downloadable). It holds the final answer text (capped at 4,000 characters), the tool calls with arguments, the failed checks and grounding codes. It is written only when the report says the run used the synthetic wallet, and text that looks like a key or token is replaced with `[redacted]`. Passing tries add nothing, and the report and baseline stay text-free.

`node scripts/live-eval.mjs --dry-run --out=.debug/live-eval [--fail=id]` exercises the same path with no model and no key.

Owner steps before the first run (the workflow is skipped until all are done):

1. Repository settings → Environments → new environment `live-evals`; limit deployment branches to `main`; optionally require a reviewer.
2. Add the environment secret `DEEPSEEK_API_KEY`. It is read by one step and goes only to the model provider.
3. Repository settings → Variables → `LIVE_EVALS_ENABLED` = `true`.

Not yet measured: the real cost of one case. The first runs may stop at the cap with cases `not_run`; raise `budgetUsd` or trim `cases` from what the report shows.

## Weekly live multi-turn eval (#269)

`.github/workflows/live-multiturn.yml` runs `node scripts/eval-multiturn.mjs --live --budget-usd=0.50 --public` every Monday and on manual dispatch, on `main` only, never on a pull request, behind the same `live-evals` environment and `LIVE_EVALS_ENABLED` switch as the daily eval (the owner steps above cover both). The script's `--budget-usd` is the cap: it stops before a dialogue that could pass it, and dialogues run round-robin by kind so a stopped run still covers every kind. About 4 runs a month at the cap add about 2 USD to the 10 USD monthly budget.

- **Job summary.** Strict pass rate (expected tool, key arguments, answer completed) overall, by reference kind (`long-range` is the 很早之前 kind) and by language, plus the referent-resolved counts and spend. Targets from #256: follow-ups at least 90%, much earlier turns at least 70%.
- **Missed week.** GitHub can delay or drop scheduled runs (on this repository the daily slot has fired 6 to 8 hours late). The daily live-eval workflow runs `scripts/check-live-multiturn-fresh.mjs`: when the newest non-skipped `live-multiturn` run is older than 8 days (or the workflow never ran for 8 days), it opens or updates one issue labelled `live-multiturn-stale`, and closes it once a run appears. `--dry-run` prints the decision only.
- **Report.** Uploaded as `live-multiturn-report` (90 days). `--public` drops call arguments, so it holds case ids, check outcomes, tool names and spend on the synthetic wallet.
- **Daily run silent.** The ops heartbeat (`scripts/ops-heartbeat.mjs`, #1102) opens `Live eval alert: not running` when the newest two scheduled daily runs could not be made (the `Live eval` job failed without writing a regression result) or none has run for more than 72 hours; see `docs/GATEWAY.md` ("Heartbeat").
- **Targets and regression issue (#1144).** `TARGETS` in `evals/multiturn/summary.mjs` holds the two numbers (overall strict pass rate at least 90%, `long-range` at least 70%) and `MIN_DIALOGUES` (30), the fewest dialogues a budget-stopped run may have run. A full live run (no `--limit` or `--case`) that misses one exits 1, and the job summary says which target was missed. A provider refusal still exits 2 and is not scored. The workflow then opens, comments on or closes one issue titled `Live multi-turn eval below target` (labels `live-eval-regression`, `ai`) on exit 0 or 1, never on exit 2 or a pull request, and fails the job on exit 1 or 2. The body is the job summary and the run link: counts, rates and kinds only. The first real result comes from the next scheduled Monday run; the PR that added this ran no live eval.
- **Weekly run silent.** The ops heartbeat also opens `Live multi-turn eval alert: not running` when the newest two scheduled weekly runs could not be made (exit 2) or none has run for more than 8 days, and closes it when a run makes its report again; see `docs/GATEWAY.md` ("Heartbeat").
- **Dry run.** `node scripts/eval-multiturn.mjs --live --dry-run --budget-usd=0.50 --public --out=.debug/mt.json --summary=.debug/mt.md` prints the same summary with a scripted model and no key. In CI the key comes from the `DEEPSEEK_API_KEY` environment variable when no `.env.local` exists.
- **Provider refusal (#713).** As in the daily eval, a refusal for account, quota or availability reasons stops the run. That dialogue and the rest are not run and are left out of the pass rates, the report records `stopped` with the category and HTTP status (no provider message), and the script exits 2, so the workflow fails and the numbers are not read as a result.

## Coverage questions (#345)

`evals/coverage-case.mjs` runs four offline cases (rental car with a recorded basis, trip delay for a card with no protection record, two held cards compared for a flight, and a Chinese rental-car variant) through the real agent loop with a scripted model that answers only from `find_protections`. Checks are code: the tool was called for the held cards, "no record found" is never "not covered" and points to the issuer's guide to benefits, primary or secondary is stated only as recorded, every number is in the tool result, and no insurance gets a dollar value. `node scripts/eval-agent.mjs --fault=not-covered` (also `invented-limit`, `valuation`, `no-tool`) breaks one rule on purpose and the matching case fails; without `--fault` the `coverage-control-*` cases require every fault to be caught. `tests/coverage-eval.test.mjs` pins this. One live case, `coverage-no-record`, is in `evals/live/config.json` in place of `hotel-colloquial`; its answer check ignores a clause that denies the forbidden claim, such as "this does not mean it has no coverage" (#361) (the config is at `maxCases`; the hotel-benefit path is also exercised by `trip-christmas-hotel`).

Since #956 a not_found card carries `checked` (outcome and date of the issuer-page check, from `protectionChecks` in the knowledge manifest). `coverage-trip-delay-page-read-names-none` and `coverage-trip-delay-page-never-read` check that a read page is stated with its date and that the guide controls, and that a never-read page is said not to have been checked; the `page-read-unchecked` fault (tests only, not in the eval script loop) claims a read for a never-read card. The live cases `coverage-names-none` and `coverage-never-read` in `fixtures.mjs` state the same wording (not in the live config; not run).

`evals/which-card-case.mjs` (#703) asks "which card" through the real agent loop with a scripted model, with a Plaid generic-issuer card in a synthetic wallet. Unknown card type: the profiled card is picked, the generic card is listed as excluded and named as not compared, and no line about it carries a number, rate, reward or benefit; the same holds for the answer code writes when the model's answer fails its checks twice. After a cross-issuer card type choice it is ranked by that product's rules; the hosted agent calls it by the catalogue name, the in-process agent by its wallet name, and the institution name is in neither the answer nor what the model receives. The `which-card-control-*` cases (`invented-rate`, `silent-omission`, `institution-name`, `no-tool`) require each fault to be caught. These checks score the scripted answer and the shipped code, not what a live model would write. `tests/which-card-eval.test.mjs` pins this in both agent modes.

## Closure and expiry answers (#1075)

`evals/closure-case.mjs` asks three questions in zh-Hans, zh-Hant and English through the real agent loop with a scripted model: closing a UR card while keeping another, closing the only MR card, and a product change the terms say nothing about. The tool reads the committed terms in `points-pooling.json`. Checks are code: the tool was called, the topic has the expected status, the answer states that outcome, cites the issuer terms by URL, names no period the terms do not give, and makes no kept / safe claim. `closure-control-*` cases require each fault (`no-tool`, `invented-grace-period`, `claims-outcome`, `no-citation`) to be caught; `tests/closure-eval.test.mjs` pins this and `tests/points-closure-reader.test.mjs` pins the reader against the committed data. The checks score the scripted answer and the shipped code, not what a live model would write; no live case was added or run.

## Follow-ups that skipped or guessed the tool · 2026-12-22 (#1334)

The weekly live run kept failing the same dialogues. Four causes, each with its fix:

- **Answered from the chat, not a tool** (`long-sr-fee-en`, `stay-nights-en`). Earlier answers reach the model without the tool calls behind them, so it copied the pattern: a fee from its own memory, only that "a fee is on record", or the last answer with the new number put in. The end of the prompt now says the calls are not shown, an earlier answer is not a pattern to copy, and such a question needs a call in this turn. The same rule placed before the topic index was unstable: `long-sr-fee-en` passed 4 of 4 runs with one prompt and 0 of 6 after an unrelated sentence was removed. It also made `ell-amex-transfer-en` fan out into more than four `convert_points` calls, which fails the turn; the tool's description now says one call returns every partner.
- **Another tool for the same plan** (`stay-programme-hans`). Only date changes had a follow-up rule. The end of the prompt now says a change to one part of a plan calls the same plan tool again. Its examples are not eval wordings.
- **A guessed price basis** (`party-unclear-ask-en`). No prompt or tool-description wording tried made the model ask, so `unclearPriceBasis` (`src/agentContext.js`) checks the user's words before a plan runs: prices from an earlier message, a new count, and no word for each or total. The loop then asks instead of running the call. The report marks that call `held`; `expect.ask` passes only when no call ran and the answer is a question.
- **Two wrong rental targets** (`rental-added-*`). "没有保障记录" (no record of cover) was read as "no cover". And the answer had to name ANA, the city or the miles, although the rental call already carried the trip's country, which only turn 1 gives; `answerRules.carried` now accepts that too. An answer and a call that both lose the trip still fail.

## Benefit facet questions · 2027-01 (#1249)

`find_benefits` also filters by `form`, `unlock`, `channel` and `requiresChoice`. A filter matches only a rule whose record states that facet; rules that fit the words but do not record it are counted in `facetFilter.recordNotStating`, and each returned rule lists only the facets its record states. `evals/benefit-facet-case.mjs` holds 16 offline player-question cases (US and HK; zh-CN, zh-TW, en) run by `tests/benefit-facet-eval.test.mjs` inside `npm run check:agent`. Each pins the expected and forbidden rules, the facets the answer may state, an issuer quote it cites, and claims it must not make for an unknown facet. The live sample has one facet case, `benefit-facet-enrollment-en` (English, `find_benefits` with `unlock: 'enrollment'`, synthetic public wallet). It took the daily slot of `benefit-instructions-en` by the same swap as #564: the cap of 16 and `budgetUsd` are unchanged, `find_benefits` keeps a live case, the English count stays at 3 or more, and the original stays in `evals/fixtures.mjs`. Result: live `not_run` (no model spend for this change); the first nightly result is reported on #1249.
