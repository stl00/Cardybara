# Hosted gateway and assistant

Users chat without a model key of their own and without an invite code (invite codes were dropped by the owner on 2026-11-16). A Cloudflare Worker holds the owner's provider key and:

- runs the **assistant agent** (`POST /v1/chat`, stl00/Cardybara#210): the agent loop, system prompt, model calls and the tools over public knowledge run in the Worker and stream the answer; the tools that read the wallet run in the extension, which posts back only their results (below);
- relays **single completions** (`POST /v1/chat/completions`, stl00/Cardybara#208), used for AI card-type suggestions.

The wallet is not uploaded by the assistant routes; only the optional `/v2/account` sync (#410) holds a copy of it, and only after the user turns it on; a signed-in user's Plaid connection (`/v2/plaid`) also keeps that connection's card data on the gateway (see PRIVACY.md). Prompt, model and knowledge changes ship by redeploying the Worker, without an extension release.

**Beta UI:** the hosted service is the only mode testers see, and it is on out of the box: Settings → AI service shows it ready with a switch to turn AI off, and no code, model key field or provider choice; there is no model-assisted bank parsing. The service needs no credential; a signed-in wallet sends its account session with assistant requests, only so its use is counted by account (#1584). The extension needs no host permission for the gateway: its requests are plain CORS requests the gateway answers for extension origins. A setting saved by an older build that still holds an invite code is rewritten without the code the first time it is read. There is no own provider key (owner decision 2026-12-13, #1115, #1130): the extension and the PWA send nothing to a model provider directly. On update, the extension deletes an own key, the developer flag and the parser's model consent an older build stored, keeps the on/off choice, and the wallet shows one notice that the assistant now uses the hosted service.

Production URL: `https://cardybara-gateway.cardybara.workers.dev` (`GATEWAY_ORIGIN` in `extension-next/model-client.js`; a test keeps the manifest's optional host permission equal to it).

Code: `gateway/src/gateway.js` (router, middleware, model proxy and the `UsageLedger` Durable Object), `gateway/src/agent.js` (the `/v1/chat` agent route), `gateway/src/worker.js` (the main module: only the fetch handler and `UsageLedger`, as Workers requires), `gateway/wrangler.jsonc`, `gateway/scripts/mock-provider.mjs`, `scripts/gateway-set-key.sh`, `scripts/gateway-set-alert-secrets.sh`, `scripts/gateway-settings.mjs` (caps and switches), `scripts/build-gateway.mjs`. The agent itself is the shared code in `src/`: `agentSession.js` (loop), `chatProtocol.js` (system prompt, reply checks), `walletAgent.js` (tools), `answerGrounding.js` / `actionClaims.js` (checks), `walletSummary.js` (per-turn summary), `cloudProtocol.js` (wire format) and `cloudChat.js` (the extension's client). Tests: `tests/gateway.test.mjs`, `tests/gateway-settings.test.mjs`, `tests/cloud-agent.test.mjs`, `tests/wallet-summary.test.mjs`, the agent suites again with `CARDYBARA_AGENT=cloud` (`npm run check:agent:cloud`), and the packaged-extension E2E `--chat --hosted`, which runs the same Worker code locally.

## The hosted assistant (`/v1/chat`)

**Split.** Cloud: `runAgentTurn` from `src/agentSession.js`, the system prompt from `src/chatProtocol.js`, every model call, and the public-knowledge tools `list_cards`, `find_benefits`, `get_card_rules`, `convert_points`, `find_protections`, `points_accounts`, `bilt_housing_points`, which run on the summary's held products against the catalogue, benefit rules, transfer routes, point-value defaults and pooling rules bundled from `src/data`. Extension: the chat UI, rendering the stream, and the wallet tools `choose_card`, `query_credits`, `plan_flight`, `plan_stay`, `plan_trip` (`WALLET_TOOLS`), which read credit marks, fee dates and point-value overrides, and `closed_cards`, which reads the cards the user closed (name, issuer, region and their opened, closed and bonus dates, never an id or tail). A closed card is not in the summary, so its result travels back only inside the tool-result round.

**What the extension sends** (`src/cloudProtocol.js`, checked field by field by the Worker; anything else is `400 bad_request`):
- the question; the trimmed history (questions, answers and `choose_card` arguments; never a tool result); the conversation memory (`src/conversationState.js`);
- the **wallet summary** (`src/walletSummary.js`): per held card its name (a name with any digit is replaced by its catalogue product's name, so no tail or amount can travel in it), bank, region, currency, catalogue product id and whether a fee date is set; and the user's point-value overrides (programme id and cents). Hidden cards are left out. No balance, statement, minimum, due date, tail, credit mark or bank text. The Worker turns it into system context with each card's programme and pooling rule;
- in a continuation only: the turn's tool-call rounds, each with the results of the wallet tools that round asked for, keyed by call id.

**A turn.** The Worker streams server-sent events: `model` (a model call starts; the extension drops its draft), `delta` (answer text), `progress`, then one of `done` (the checked answer, memory, trimmed history), `tool_request` or `error`. When the model calls a wallet tool, the Worker runs nothing of that round, sends `tool_request` with the round's messages, the wallet calls, the remembered trip dates and a signature, and ends the stream. The extension checks that every requested call is a wallet tool of the newest round, runs it locally, and posts the same turn again with the rounds and those results only. The Worker replays the signed rounds without asking the model again (public tools run again, deterministically) and continues. A turn has at most 5 model rounds plus one repair.

**No server state.** Nothing is stored between requests. Rounds are signed with HMAC-SHA256 (key derived from `TURN_KEY` if set, else `PROVIDER_KEY`), binding a 10-minute expiry, the question, history, memory, summary and every round's message: the extension can only answer calls the agent made (`400 turn_invalid`), and a stale continuation is `409 turn_expired`.

**Checks.** Grounding and action-claim checks (`answerGrounding.js`, `actionClaims.js`) run in the Worker on every answer, against the knowledge results it computed and the wallet results the extension posted for this turn, with the same single repair and code-written fallback as before. The streamed draft is shown while it arrives; only the final checked answer is kept, and a repair is never streamed.

**Caps and limits.** Every model call of a turn reserves its worst case and settles it, exactly as on the proxy, so a turn of three calls counts three requests against the client's daily cap. Body limit `MAX_BODY_BYTES`, history ≤ 64 messages, ≤ 150 summary cards, ≤ 4 calls a round, each wallet result ≤ 60,000 characters, wallet day within three days of the Worker's clock. Stopping the chat cancels the turn in the Worker: the provider call is aborted and its worst case stays charged.

**Log line** (one per request): time, route, status, error code (and, for a cap, `limit`: `client_requests`, `client_tokens`, `client_day`, `account_month`, `daily_budget` or `monthly_budget`), `counted` (`account` or `network`: whose counters were used, never which), `model_calls`, summed prompt and completion tokens, `rounds_replayed`, `wallet_results`, `wallet_calls`, `answered`. Never a question, answer, card, summary or result.

**No own key.** The own-key transport was retired with #1130. The same agent code (`src/agentSession.js`) still runs against the local server beside `npm run dev`, which reads its key from `.env.local`, so local development needs no Worker; live evals call the provider from Node (`scripts/deepseek-client.mjs`).

## What the gateway does

- **Router:** `ROUTE_TABLE` in `gateway.js` lists each route with its path, method and handler: `POST /v1/chat` (the assistant, `agent.js`), `POST /v1/chat/completions` (model proxy), `POST /v1/invite` (kept for older builds, below) the Web Push routes below and `GET /v1/version` (next bullet). No route needs a credential. Everything else is 404/405.
- **`GET /v1/version` (#962):** public and read-only, for seeing deploy drift without the alert tokens. It answers `200 {commit, versionId, uploadedAt}` from the `CF_VERSION_METADATA` binding alone (fields `tag`, `id`, `timestamp`; Cloudflare's version metadata docs, checked 2026-12-06): `commit` is the version tag when it is 7 to 40 lowercase hex digits with an optional `-dirty` (`gateway-release.mjs tag` writes 12), else `null` (untagged or malformed; the raw tag text is never echoed); `versionId` is the id when it has the shape `describeVersion` accepts, else `null`; `uploadedAt` is `timestamp` as ISO 8601, or `null` when missing or unparseable. No Origin, credential, client id, KV, D1, Durable Object or provider call is involved, so it answers with only that binding (or none). `Cache-Control: no-store`; any method other than GET answers `405` with `Allow: GET`. It is one request log line like every route and is not metered in the Analytics Engine dataset. Everything it returns is public repository data (a commit id and a Cloudflare version id and time), no user data.
- **Middleware** (exported, reused by later routes): `clientId` (the salted daily hash below), `readJson` (content type and body cap), `reserve` (caps; returns `settle`), `callProvider` (owner key, timeout, errors as codes).
- **No invite codes; older builds keep working.** Extension builds from before 2026-11-16 send `Authorization: Bearer cdy_…` on every request and check a saved code with `POST /v1/invite`. The gateway ignores such a code on every route, and `/v1/invite` always answers `200 {"status":"active"}` (with or without a code, nothing forwarded, nothing counted), so those builds work unchanged. The old `invite:` records in KV are no longer read.
- **Client id:** a client is its network address (`CF-Connecting-IP`; an IPv6 address counts by its /48, a whole site's allocation, so one subscriber cannot spread over 65,536 /64s; an IPv4-mapped IPv6 address `::ffff:a.b.c.d` counts as its IPv4). A request without `CF-Connecting-IP` is `400 bad_request` (log `reason: no_client_address`): Cloudflare always sets it, and without it every caller would share one bucket. The Worker never stores the address: it uses `clientId`, the first 128 bits of HMAC-SHA256 over the UTC day and that address, keyed by the required secret `CLIENT_SALT` (at least 16 characters; without it the gateway answers `503 gateway_not_configured`). Only a local run (`LOCAL_DEV=1`: the `local` env of `wrangler.jsonc`, the tests and the E2E) may go without the header and falls back to a key derived from `PROVIDER_KEY`. The id changes every UTC day, so one day's counters cannot be linked to another's, and it cannot be turned back into an address without the secret. It is the key of the per-client counters and of the rate limiter, and is never logged or written to metrics.
- **Who is counted (#1584):** a client is the signed-in account, else the network address. The wallet sends its account session (`Authorization: Bearer cbs_…`) with model requests; the gateway reads the user from the session row, never from the client, again for every model call (so a turn that outlives its account does not bring its counters back). No session, or a forged, expired or unreadable one, counts by address and never fails the chat. Both ids are salted hashes under `CLIENT_SALT`: an address's changes every UTC day, an account's every calendar month.
- **Caps:** per client per UTC day (requests, tokens and spend), per account per calendar month (spend; an address has no monthly line, because its id is deleted every day), and two budgets in USD for all clients together: per UTC day (`DAILY_BUDGET_USD`, default the monthly budget / 30, so spend spread over many addresses cannot burn the month in a day) and per calendar month. Before forwarding, a single Durable Object reserves the request's worst case (body bytes as input tokens plus `max_tokens` as output, priced with `PRICE_*`); the check and the increment run in one queued operation, so parallel requests cannot overrun a cap. After the reply the reservation is replaced by the provider's actual usage. A refusal (4xx, 429) releases its cost but still counts as a request; a timeout, dropped connection, 5xx, redirect, garbled reply or reply without usage keeps the worst case, because the provider may have billed it. Actual use above the worst case is charged in full and logged with `overrun: true`: that means the worst-case assumption (a token is at least one byte, reasoning off) broke, so re-check it whenever `PROVIDER_URL` or the model changes. The first request of each UTC day deletes every earlier day's per-client keys (`d:` model use, `p:` push writes), every earlier month's account keys (`a:`) and reservations older than yesterday, and strips those keys from yesterday's still-open reservations, which keep only what the budgets (and the account's current month) need; so an address's id is kept for its own UTC day only and an account's for its own month. Before a day's keys go, the ledger keeps a summary without ids for 35 days (`s:<day>`: spend, number of clients, the 20 highest totals, clients stopped per line) for the alerts and the weekly report. Deleting the account deletes its counters at once. A Durable Object alarm set for just after midnight UTC does the same when no request comes, and a reservation that settles after midnight does not write its day back. Over a daily line of the client the gateway answers `429 daily_requests` or `429 daily_tokens`, and over the account's month or either budget `429 monthly_budget`: the codes every extension build already knows. `limit`, in the answer (`{"error":{"code","limit"}}`, and in a stream's `error` event) and in the log line, says exactly which line it was (`LIMIT_CODES` in `gateway.js`). The chat says so in Chinese, Traditional Chinese or English ("this network has reached today's limit" for the client's caps, "the hosted service reached its usage limit" for the budgets). The caps start from the vars in `wrangler.jsonc` and can be changed in KV without a deploy (`set-caps` below).
- **Streaming:** a request with `"stream": true` is forwarded with `stream_options.include_usage` and the provider's server-sent events pass through unchanged (size-capped); the final usage chunk settles the reservation and writes the log line when the stream ends. A stream without usage keeps its worst case. The assistant route reads the same provider stream itself (`readStream` in `agent.js`) and re-emits its own events.
- **Forwarded fields only:** `model` (must be in `ALLOWED_MODELS`), `messages` (text roles only), `tools`, `tool_choice`, `max_tokens` (≤ `MAX_OUTPUT_TOKENS` on the agent; ≤ 600 on the proxy), `temperature`, `response_format` (`json_object`/`text`), `stream`. Reasoning is forced off; any other field is dropped. Body limit `MAX_BODY_BYTES` (256 KB), enforced while streaming. **`/v1/chat/completions` takes only what its one real use, card-type suggestion, needs** (`COMPLETION_LIMITS` in `gateway.js`): `max_tokens` ≤ 600 (600 when missing), at most 4 messages and 32,000 characters of message text and tools in all; anything larger is `400 bad_request`, so the credential-free proxy is not a general-purpose model.
- **CORS:** only `ALLOWED_ORIGINS`. The alpha is loaded unpacked, so every tester's extension id differs; the default `chrome-extension://*` admits any extension origin but no web page. The origin check stops other web pages, not a determined script (which can send any `Origin`): spend is bounded by the per-client daily cap, the rate limiter and the monthly budget. Once the id is pinned (store listing or a manifest `key`), set the exact `chrome-extension://<id>`. The hosted web wallet is admitted by listing its exact `https://` origin (comma-separated, no path, no wildcards; `http://` is never allowed).
- **Errors:** provider failures pass through as a code only (`provider_rejected`, `provider_rate_limited`, `provider_error`, `provider_unreachable`, `provider_timeout`); provider text never reaches the client because it can echo the request. Redirects are never followed.
- **Logging:** one JSON line per request: time, route, status, error code, prompt and completion tokens. Never bodies, codes, keys, addresses, client ids or wallet data. Workers Logs keeps these lines for reading usage; the platform's invocation logs (request metadata) are turned off in `wrangler.jsonc` so no request header is kept. After the first deploy, open one log entry in the dashboard and confirm it carries no `Authorization` header.
- **Rate limit:** a Workers Rate Limiting binding (`RATE_LIMITER`, 60 requests a minute per client, keyed by the hashed client id) runs before any KV or ledger call. The gateway refuses to run without it (except a local run against an http mock). A limited request is still a Worker invocation, so it does not protect the Workers request quota; on workers.dev there is no WAF in front.
- **Fail closed:** a missing `PROVIDER_KEY`, `CLIENT_SALT` (outside `LOCAL_DEV`), `USAGE` or `RATE_LIMITER` binding, model list, origin list or a malformed number answers `503 gateway_not_configured`. The KV binding (`INVITES`, a name kept from the invite codes) is optional for chat: without it the vars caps apply and Web Push answers `push_unavailable`.

## Run it locally

Needs Node 22 for wrangler. From `gateway/`:

```sh
cp .dev.vars.example .dev.vars                 # synthetic PROVIDER_KEY the mock accepts; .dev.vars is gitignored
node scripts/mock-provider.mjs &               # mock provider on 127.0.0.1:8799
npx wrangler@4.155.0 dev --env local --port 8798
```

Then `POST http://127.0.0.1:8798/v1/chat/completions` with `Origin: chrome-extension://` plus 32 letters a–p and a JSON body; no code is needed. The local env sets `LOCAL_DEV=1` (no `CF-Connecting-IP` or `CLIENT_SALT` needed) and allows 20 requests per client a day (`DAILY_REQUESTS_PER_CLIENT`).

The assistant: from the repository root `node scripts/gateway-dev-smoke.mjs http://127.0.0.1:8798`. It runs one turn through the extension's own client with a synthetic wallet (the mock calls `list_cards` and `query_credits`, so the turn makes one round trip), the same turn as an older build that sends a code and checks `/v1/invite`, and the controls that must fail: a wallet field beside the question, a forged round. CI runs it, and the accounts smoke below, on every PR and push under `wrangler dev --env local` (workerd, a local D1, Node 22, no Cloudflare login or secret): job `gateway-workerd` in `.github/workflows/ci.yml`, which fails on a smoke failure or an uncaught exception in the wrangler log. Its `WRANGLER` variable is the one wrangler version the repository uses (the docs, scripts and the Pages workflows name the same one; a test fails when two differ), so a bump is one search and replace of `wrangler@<version>`. The `local` env sets `DAILY_BUDGET_USD` to 1: without it the daily budget is 1/30 USD, less than one agent turn's worst-case reservation, and workerd refuses the first turn with `monthly_budget`.

The Cron Triggers: from the repository root `node scripts/gateway-scheduled-smoke.mjs` (#979, #991; Node 22; no server to start first). Its first run starts its own `wrangler dev --env local --test-scheduled` on port 8797 (`--port` changes it) with a throwaway state directory, so your local D1 and KV are not touched, and calls `/__scheduled` for `7 * * * *` and then `*/15 * * * *`. Seeded with synthetic data only: one expired and one fresh session, and one `push:` device whose fire times are all in the future. It passes when the alert check and the weekly report log `github_token_missing`, the purge removes only the expired session, the push sender logs all-zero counts and leaves the device as it was, and the log has no uncaught exception or error. No alert token is set (it refuses to run if a `gateway/.dev.vars` or `.env` file has one), so GitHub and the Analytics Engine are never called; the push VAPID pair is generated for the run. Never make the seeded device due: push endpoints are real push service hosts, and sending stays covered by `tests/gateway-push.test.mjs`. `--log <file>` keeps the wrangler log of both runs. CI runs it as the last smoke of job `gateway-workerd`.

Its second run (#991) does the alert check and the weekly report with tokens. It passes synthetic placeholders for `GITHUB_TOKEN`, `ANALYTICS_SQL_TOKEN` and `CF_ACCOUNT_ID` with `--var`, and points both APIs at `gateway/scripts/mock-alert-apis.mjs` (loopback, in memory; it records method, path and header names, never values) with `LOCAL_CLOUDFLARE_API_URL` and `LOCAL_GITHUB_API_URL`. `alerts.js` reads those two only when `LOCAL_DEV` is `1`, and only as `http://127.0.0.1:<port>` or `http://localhost:<port>`; otherwise the real hosts are used. The run's main module is `gateway/scripts/loopback-only-worker.mjs`, the real Worker with every other outgoing `fetch` refused, so a broken override fails the smoke instead of reaching GitHub or Cloudflare. The mock's rows breach `errors` and leave `accounts` healthy: the first `7 * * * *` call must open one `Assistant alert: errors` issue, close the already open `abuse` one and post the weekly report; the second must comment on the open incident and not post the week again.

## Deploy (orchestrator, via wrangler or the Cloudflare API)

The Worker imports the agent and the public knowledge from `src/`, so it is uploaded as one bundled ES module. No account id is committed; the KV namespace id (`332d4b90299846508c1c85fc2c51411c`, not a secret) is in `gateway/wrangler.jsonc`.

1. Upload with wrangler, which bundles `gateway/src/worker.js` itself: `npx wrangler@4.155.0 deploy --config gateway/wrangler.jsonc --env="" --tag "$(node scripts/gateway-release.mjs tag)"` (the top-level environment). Or with the Workers scripts API: `npm run build:gateway` writes `gateway/dist/worker.js` (about 2.9 MB, 350 KB gzipped; never committed); upload it as the only module, as the main module `worker.js`, with `"annotations": {"workers/tag": "<output of node scripts/gateway-release.mjs tag>"}` in the upload metadata, the vars of `wrangler.jsonc`, the `INVITES` KV binding, the `USAGE` Durable Object binding (class `UsageLedger`), the `RATE_LIMITER` ratelimit binding and migration `v1` (`new_sqlite_classes: ["UsageLedger"]`, already applied). Since the invite codes were dropped the vars are `DAILY_REQUESTS_PER_CLIENT`, `DAILY_TOKENS_PER_CLIENT`, `PUSH_WRITES_PER_CLIENT` and `MAX_PUSH_DEVICES`, with `DAILY_BUDGET_USD` optional (the old `*_PER_CODE` names are still read if the new ones are missing); Since #208 the Worker also has the `AGENT_METRICS` Analytics Engine binding (dataset `cardybara_agent_metrics`), the `CF_VERSION_METADATA` binding, the `VAPID_SUBJECT` var and the Cron Triggers `7 * * * *` and `*/15 * * * *`; no new migration (the ledger's alarm needs none). **Required secret `CLIENT_SALT`** (at least 16 random characters, for example `openssl rand -base64 32 | npx wrangler@4.155.0 secret put CLIENT_SALT --config gateway/wrangler.jsonc`, never printed or committed): set it before or with the deploy that drops the invite codes, or every request answers `503 gateway_not_configured`. Rotating it only restarts that day's per-client counts. Optional secret `TURN_KEY` for the round signatures (without it they use a key derived from `PROVIDER_KEY`). The Worker answers `503 gateway_not_configured` until the provider key and the salt are set.
   **Version tag (#854).** Every upload and deploy, by either route and by `gateway-release.mjs upload` (Release), tags the Worker version with the commit it was built from: `node scripts/gateway-release.mjs tag` prints the first 12 hex digits of `git rev-parse HEAD`, plus `-dirty` when `git status --porcelain` is not empty (uncommitted or untracked files), and makes no network call. Deploy from a clean checkout of `main` so the tag names a commit that exists there. Cloudflare's limit for a version tag (`workers/tag`, the same value as wrangler's `--tag`) is 100 bytes (Workers scripts API schema, checked 2026-12-05); the tag is at most 18 characters, so it is never shortened. The Worker reads it back as `CF_VERSION_METADATA.tag` (`gateway/src/release.js`) and shows it beside its version id in the weekly report and in alert issues; a tag not matching `^[0-9a-f]{7,40}(-dirty)?$`, or none (a version uploaded before #854 or without the flag), shows as `untagged`. A commit id is public repository data, no user data, and needs no secret, binding or resource. `GET /v1/version` shows the running commit without a token (compare it with `main`).
2. **Startup and plan.** Workers rejects a script that spends too much CPU at startup (error 10021). The agent and its knowledge build their indexes when first evaluated (about 400 ms), so `gateway.js` imports `agent.js` lazily: the script starts in about 15 ms, the first `/v1/chat` request on an instance pays the load, and the proxy and invite routes never do (`tests/gateway-startup.test.mjs` measures the built bundle). That first-request load and the knowledge tools (about 5–30 ms of CPU per call) are over the Free plan's 10 ms of CPU per request, so the account needs Workers Paid (US$5 a month, 30 s CPU by default); on Free the assistant would fail with error 1102 while the proxy keeps working.
3. **Owner, once:** set the provider key without anyone else handling it. Required before the hosted service opens: create a separate DeepSeek key for the gateway with its own spend limit at the provider, and put it in the same file as `DEEPSEEK_GATEWAY_API_KEY`; the script uses it in preference to `DEEPSEEK_API_KEY`. The provider-side limit backs up the gateway's own budget, and gateway spend stays apart from personal use.

   ```sh
   CARDYBARA_MODEL_CONFIG=/path/to/.env.local scripts/gateway-set-key.sh
   ```

   It reads `DEEPSEEK_API_KEY` from that file and pipes it to `wrangler secret put PROVIDER_KEY`; the key is never printed. Run it again to rotate.
4. Test with the extension: a question that needs a wallet tool ("本期酒店 credit 用了吗？") exercises the round trip.

Emergency stop: `node scripts/gateway-settings.mjs set-caps --monthly-usd 0` (KV caching can take about a minute to apply it everywhere), or `npx wrangler secret delete PROVIDER_KEY --config gateway/wrangler.jsonc` (every request then answers 503). A leaked provider key: rotate it at the provider, then run `gateway-set-key.sh` again.

## Caps

`scripts/gateway-settings.mjs` (was `gateway-codes.mjs`; its invite commands are gone) uses the Cloudflare API when `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `CARDYBARA_KV_NAMESPACE_ID` are set, otherwise a logged-in wrangler.

```sh
node scripts/gateway-settings.mjs caps
node scripts/gateway-settings.mjs set-caps --daily-requests 100 --monthly-usd 5                 # raising any cap needs --yes
```

KV changes can take about a minute to reach every location.

| Cap | Var default | Meaning |
| --- | --- | --- |
| `dailyRequests` / `DAILY_REQUESTS_PER_CLIENT` | 200 | model calls per client per UTC day (a chat question is 2–4) |
| `dailyTokens` / `DAILY_TOKENS_PER_CLIENT` | 300000 | tokens per client per UTC day (worst case reserved up front; at most about US$0.70 a day at the example prices) |
| `dailyUsdPerClient` / `DAILY_USD_PER_CLIENT` | 2 | spend per client per UTC day; `set-caps --client-daily-usd` |
| `monthlyUsdPerAccount` / `MONTHLY_USD_PER_ACCOUNT` | 10 | spend per signed-in account per calendar month (UTC); `set-caps --account-monthly-usd` |
| `monthlyBudgetUsd` / `MONTHLY_BUDGET_USD` | 10 | all clients together, per calendar month (UTC) |
| `dailyBudgetUsd` / `DAILY_BUDGET_USD` | monthly / 30 (about 0.33) | all clients together, per UTC day; `set-caps --daily-usd` |
| `PUSH_WRITES_PER_CLIENT` | 20 | Web Push PUT and DELETE per client per UTC day (`429 push_daily_limit`) |
| `MAX_PUSH_DEVICES` | 5000 | push devices stored in all; a PUT of a new device beyond it is `503 push_capacity` |
| `PRICE_INPUT_USD_PER_MTOK` / `PRICE_OUTPUT_USD_PER_MTOK` | 0.6 / 2.4 | set at or above the provider's list price; cache discounts are not counted, so spend is over-estimated |
| `MAX_OUTPUT_TOKENS` | 8192 | the wallet's bank parsing asks for 8192 |

The per-client defaults are the old per-code ones, so a tester gets the same daily allowance as with a code. Signed out, a client is a network address, so people behind one address (a household, an office, a carrier NAT) share it; signed in, each account has its own. If that bites, raise `dailyRequests` / `dailyTokens` with `set-caps --yes`, which applies at once with no deploy. The monthly budget stays the ceiling on total spend.

## Read usage

- Cloudflare dashboard → Workers → `cardybara-gateway` → Logs: sum `prompt_tokens` / `completion_tokens` by `route`, or filter by `error` (`daily_requests`, `daily_tokens`, `monthly_budget`, `push_daily_limit`, `push_capacity`, `rate_limited`…) and `limit`. There is no per-tester view: the log carries no client or code id.
- Live: `npx wrangler@4.155.0 tail cardybara-gateway --format pretty`.
- The provider's own usage page is the source of truth for money spent.

## Metrics

Besides the log line, the Worker writes one Workers Analytics Engine data point per `/v1/chat` turn and per `/v1/chat/completions` request (`gateway/src/metrics.js`), so quality is read with SQL. The binding `AGENT_METRICS` (dataset `cardybara_agent_metrics`) and `CF_VERSION_METADATA` are declared in `gateway/wrangler.jsonc`; without them (local runs, tests) nothing is written and nothing fails. A write is wrapped and not awaited, so it can neither fail nor slow a turn. A data point holds counts, durations, codes and release identity only: never a question, an answer, a card, a wallet summary, an address or a client id. Refused requests are written too.

| Field | Meaning |
| --- | --- |
| `index1` | the route (`agent` or `chat`); until 2026-11-16 it was the invite code id |
| `blob1` `route` | `agent` (`/v1/chat`) or `chat` (`/v1/chat/completions`) |
| `blob2` `version_id` | Worker version id from the version metadata binding |
| `blob3` `prompt_hash` | first 8 hex digits of the SHA-256 of the system prompt (`src/chatProtocol.js`); agent route only |
| `blob4` `snapshot_id` | knowledge `snapshotId` from `src/data/knowledge/manifest.json`; agent route only |
| `blob5` `model` | model name sent to the provider |
| `blob6` `error` | error code, empty when none |
| `blob7` `tool_counts` | `name:count,…` of tools the turn ran (names only); a `tool_request` lists the wallet calls it asked for |
| `blob8` `client_channel` | where the request came from, one fixed word (#881): `extension` (any `chrome-extension://` origin), `web` (an origin listed in `ALLOWED_ORIGINS`) or `other` (anything else, including refused origins). Never the origin itself or an extension id. Empty on points written before #881 |
| `blob9` `client_build` | the build the client named (#881): the extension's manifest `version_name`, else its `version` (from #1137 the product version, e.g. `1.0.569`; older packages send their label, e.g. `0.2.0-beta.1`), or the web build's short commit, sent as the `build` query parameter of `/v1/chat` and `/v1/chat/completions` (`extension-next/model-client.js`). Written only when it matches `^[0-9][0-9A-Za-z.-]{0,31}$` or `^[0-9a-f]{7,12}$`; anything else, or nothing (every build released before #881), is `unknown`. A malformed build is never refused. Empty on points written before #881 |
| `blob10` `tool_refusals` | tool requests of the model that were refused (#1642), at most two, as `tool.argument:rule`, e.g. `find_benefits.region:not-in-list` or `any:too-many`; fixed names only, never a value. Written whether or not the model then corrected the request; `error` is set only when the turn failed |
| `double1` `status` | HTTP status |
| `double2` `model_calls` | model calls made by this request |
| `double3` `rounds_replayed` | tool rounds of an earlier request replayed in this one |
| `double4` `wallet_calls` | wallet calls this request asked the extension for (a `tool_request`) |
| `double5` `prompt_tokens`, `double6` `completion_tokens` | provider usage, as in the log line |
| `double7` `duration_ms` | whole request, including the streamed answer |
| `double8` `repaired` | 1 when the answer needed the single repair |
| `double9` `fallback` | 1 when code wrote the answer after a failed repair |
| `double10` `model_answered` | 1 when the model's own answer was sent (answered and not `fallback`) |
| `double11` `tool_request` | 1 when the turn ended asking for wallet tools |
| `double12` `answered` | 1 when an answer was sent |
| `double13` `public_tool_calls` | public-knowledge tool calls in an answered turn |
| `double14` `wallet_results` | wallet tool results the extension sent with this request |

The build travels as a query parameter, not a header or body field, so clients and gateways of either age keep working: a gateway from before #881 ignores it, while a new header would fail its CORS preflight (`Access-Control-Allow-Headers` stays `Authorization, Content-Type`) and a new field its strict `/v1/chat` body check. Example, agent turns per channel and build over the last 14 days:

```sql
SELECT blob8 AS channel, blob9 AS build, SUM(_sample_interval) AS turns
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
  AND timestamp > NOW() - INTERVAL '14' DAY
GROUP BY channel, build ORDER BY turns DESC
```

Account routes (#571). Each request to an account route (`/v2/account/...`: sign-up, code, sign-in, sign-out, password reset and change, wallet sync, export, delete, passkeys) writes one point with `blob1` = `account`. Its positions are its own, shorter than the agent table; agent queries filter on `blob1 = 'agent'` and are unchanged, and the unfiltered per-route queries below now name `agent` and `chat`. Refused requests (wrong origin, bad body, rate limit) are written too; a path that is no account route is not (the Plaid routes have their own point, below).

| Field | Meaning |
| --- | --- |
| `index1`, `blob1` | `account` |
| `blob2` `name` | one of a fixed list: `signup`, `code` (verify), `signin`, `signout`, `renew` (session renewal), `forgot`, `reset`, `password`, `sync_pull` (wallet GET), `sync_push` (wallet PUT), `export`, `delete`, `passkey` (all passkey routes), `chat_pull`, `chat_push`, `chat_delete`, `chat_key` (encrypted chats, #1227). Never a path parameter such as a credential id |
| `blob3` `error` | the error code of the answer, empty when none; only codes of a fixed list (`code_invalid`, `invalid_credentials`, `stale_revision`, `mail_failed`, `account_unavailable`, `rate_limited`...), anything else is `other` |
| `double1` `status` | HTTP status |
| `double2` `duration_ms` | whole request |
| `double3` `mails_sent` | sign-in code mails this request sent or tried to send through Email Sending (#860): 1 for a sign-up (the code, or the notice to an already verified email), a resend and a reset for an existing account, also when the send failed (`mail_failed`); 0 for every other request, including a reset for an email with no account (`/forgot` answers 202 either way, so route counts cannot stand in for mails). Appended in #860: points written before it read 0, and queries on `double1`/`double2` are unchanged |
| `double4` `wallet_bytes` | stored size in bytes of the wallet document a successful `PUT /v2/account/wallet` wrote (#1066), the same number as `size` in the answer; 0 for every other request, including a refused push (`too_large`, `invalid_document`, `stale_revision`, auth errors) and a pull. A number only: no section names, card counts or any content of the document. Appended in #1066: points written before it read 0 (a missing value), and queries on `double1`..`double3` are unchanged. Plaid and web push points have no such field |

A point holds no email address, user id, session id, device id, address, code, password, token or wallet content. Month-to-date mails (the `mail` alert below):

```sql
SELECT SUM(_sample_interval * double3) AS mails
FROM cardybara_agent_metrics WHERE blob1 = 'account' AND timestamp >= toDateTime('<YYYY-MM>-01 00:00:00')
```

Largest and p95 stored wallet of the last 7 days against the cap (#1066; the weekly report has the same numbers):

```sql
SELECT MAX(double4) AS largest_bytes, quantileWeighted(0.95, double4, _sample_interval) AS p95_bytes
FROM cardybara_agent_metrics WHERE blob1 = 'account' AND blob2 = 'sync_push' AND double4 > 0 AND timestamp > NOW() - INTERVAL '7' DAY
```

Example, 5xx rate per route over the last hour (run once after the deploy that adds this):

```sql
SELECT blob2 AS name, SUM(_sample_interval) AS requests,
  SUM(_sample_interval * IF(double1 >= 500, 1, 0)) AS errors_5xx,
  SUM(_sample_interval * IF(double1 >= 500, 1, 0)) / SUM(_sample_interval) AS rate_5xx
FROM cardybara_agent_metrics WHERE blob1 = 'account' AND timestamp > NOW() - INTERVAL '1' HOUR
GROUP BY name ORDER BY rate_5xx DESC
```

Plaid routes (#615). Each request to a Plaid route writes one point with `blob1` = `plaid`, the same fields as an account point (`blob2` name, `blob3` error, `double1` status, `double2` duration_ms; no `mails_sent`). Names are one fixed word per route and method: `link_start` (POST `/v2/plaid/link`), `link_page` (GET same path), `link_oauth_return` (the same GET when its query has `oauth_state_id`, i.e. the bank's OAuth redirect back to the page, #862; only the parameter's presence is read, never its value, so `link_oauth_return` well above `link_complete` means OAuth returns are being lost, for example landing in another browser), `link_token`, `link_complete`, `link_exit`, `cards`, `transactions`, `refresh`, `item_remove`, `webhook`. `blob3` is only a gateway code of a fixed list (the account list plus `plaid_error`, `plaid_limit`, `link_expired`, `item_not_found`, `webhook_invalid`); anything else, and any Plaid `error_code`, is written as `other`. A point never holds an item id, account id, access, public or link token, link handle, institution name, mask, amount or transaction data, and a wrong method or unknown path is not written. Example, status and error mix per route over the last day (run once after the deploy that adds this, and compare with a real link or refresh):

```sql
SELECT blob2 AS name, blob3 AS error, double1 AS status, SUM(_sample_interval) AS requests,
  SUM(_sample_interval * double2) / SUM(_sample_interval) AS avg_ms
FROM cardybara_agent_metrics WHERE blob1 = 'plaid' AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY name, error, status ORDER BY requests DESC
```

Web push subscription routes (#625). Each request to `PUT /v1/push`, `DELETE /v1/push` or `GET /v1/push/key` writes one point with `blob1` = `webpush`, the same fields as an account point (`blob2` name, `blob3` error, `double1` status, `double2` duration_ms; no `mails_sent`). Names are `subscribe`, `unsubscribe` and `key`. `webpush` is not the sender's `push` below, so the sender queries and the `push` signal are unaffected. `blob3` is only a code of the fixed list, which includes `push_unavailable`, `push_capacity` and `push_daily_limit`; anything else is `other`. Refused requests are written too; a preflight, a wrong method or an unknown path is not. A point never holds an endpoint, subscription key, device id, fire time, reminder kind or text, address or client id. Example, status and error mix per route over the last day (run once after the deploy that adds this, and compare with a real subscribe from the phone):

```sql
SELECT blob2 AS name, blob3 AS error, double1 AS status, SUM(_sample_interval) AS requests,
  SUM(_sample_interval * double2) / SUM(_sample_interval) AS avg_ms
FROM cardybara_agent_metrics WHERE blob1 = 'webpush' AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY name, error, status ORDER BY requests DESC
```

Push sender runs (#569). Each run of the 15-minute push sender (`sendDuePushes`, `gateway/src/push.js`) that is not skipped (no VAPID secrets) writes one point to the same dataset, with `blob1` = `push` and no other string field. Agent-turn queries filter on `blob1 = 'agent'` and are unchanged. The doubles are positional and mean something else than the table above:

| Field | Meaning |
| --- | --- |
| `index1`, `blob1` | `push` |
| `double1` `due` | devices with a fire time due at the start of the run |
| `double2` `sent` | devices the push service accepted |
| `double3` `gone` | devices deleted because the push service refused the subscription (400, 403, 404, 410) |
| `double4` `failed` | devices not sent (push service error, network failure, unreadable record); due times stay for the next run |
| `double5` `expired` | due times dropped after waiting more than two days |
| `double6` `devices` | devices taken by this run (at most 200; the rest wait for the next run) |
| `double7` `oldest_due_age_s` | age in seconds of the oldest due fire time at the start of the run, 0 when nothing is due |

A point holds counts and one age: never a device id, endpoint, subscription, card or reminder text. A run that throws midway is written too, with the counts so far. Example, per day:

```sql
SELECT toDate(timestamp) AS day, SUM(_sample_interval) AS runs, SUM(_sample_interval * double2) AS sent,
  SUM(_sample_interval * double4) AS failed, MAX(double7) AS worst_oldest_due_age_s
FROM cardybara_agent_metrics WHERE blob1 = 'push' AND timestamp > NOW() - INTERVAL '7' DAY GROUP BY day ORDER BY day
```

Purge runs (#844). Each hourly purge of expired account rows (`purgeExpired`, `gateway/src/purge.js`, see Accounts) that is not skipped (no `DB` binding) writes one point, with `blob1` = `purge` and no other string field. The doubles are positional (`PURGE_DOUBLES` in `gateway/src/metrics.js`):

| Field | Meaning |
| --- | --- |
| `index1`, `blob1` | `purge` |
| `double1` `sessions` | expired `sessions` rows deleted by this run |
| `double2` `email_codes` | expired `email_codes` rows deleted |
| `double3` `passkey_challenges` | expired `passkey_challenges` rows deleted |
| `double4` `auth_limits` | spent `auth_limits` rows deleted |
| `double5` `failed` | tables whose statement failed (their rows count 0 above) |
| `double6` `capped` | tables that deleted the per-run cap of 500 rows (`PURGE_PER_TABLE`): their backlog did not fit in this run |

A point holds counts only: never an email, user id, token, key or row content, nor the error text of a failed statement. Example, per day (run once after the deploy that adds this):

```sql
SELECT toDate(timestamp) AS day, SUM(_sample_interval) AS runs,
  SUM(_sample_interval * double1) AS sessions, SUM(_sample_interval * double2) AS email_codes,
  SUM(_sample_interval * double3) AS passkey_challenges, SUM(_sample_interval * double4) AS auth_limits,
  SUM(_sample_interval * IF(double5 > 0, 1, 0)) AS runs_with_failed_table,
  SUM(_sample_interval * IF(double6 > 0, 1, 0)) AS runs_at_cap
FROM cardybara_agent_metrics WHERE blob1 = 'purge' AND timestamp > NOW() - INTERVAL '7' DAY GROUP BY day ORDER BY day
```

Example queries against the SQL API (`POST https://api.cloudflare.com/client/v4/accounts/<account>/analytics_engine/sql`; the account id stays out of Git):

```sql
-- repair rate and fallback rate by version per day (answered agent turns)
SELECT toDate(timestamp) AS day, blob2 AS version, SUM(_sample_interval) AS turns,
  SUM(_sample_interval * double8) / SUM(_sample_interval) AS repair_rate,
  SUM(_sample_interval * double9) / SUM(_sample_interval) AS fallback_rate
FROM cardybara_agent_metrics WHERE blob1 = 'agent' AND double12 = 1 AND timestamp > NOW() - INTERVAL '14' DAY
GROUP BY day, version ORDER BY day, version
```

```sql
-- p95 duration by route
SELECT blob1 AS route, quantileWeighted(0.95, double7, _sample_interval) AS p95_ms
FROM cardybara_agent_metrics WHERE blob1 IN ('agent', 'chat') AND timestamp > NOW() - INTERVAL '7' DAY GROUP BY route
```

```sql
-- tokens by route per day
SELECT toDate(timestamp) AS day, blob1 AS route,
  SUM(_sample_interval * (double5 + double6)) AS tokens
FROM cardybara_agent_metrics WHERE blob1 IN ('agent', 'chat') AND timestamp > NOW() - INTERVAL '7' DAY GROUP BY day, route ORDER BY day, tokens DESC
```

### Connector read health (`/v1/connector/health`, #1132)

The connector posts one report after each bank read, unless the user switched it off in Settings. Only `chrome-extension://` origins; `204` on success, `400` for any key or value outside the allow-list of `extension-next/health-core.js` (both sides use it), `413` over 512 bytes. No credential. The network address is not stored: as on other routes, its salted daily hash keys the rate limiter. The log line holds time, route and status, nothing from the body.

One data point per accepted report: `index1` and `blob1` = `health`, `blob2` bank (registry name), `blob3` connector version, `blob4` outcome (`ok`, `partial`, `structure_changed`, `needs_login`, `cancelled`, `no_data`), `blob5` what was read (`statement`, `points`, `offers`, comma-joined, may be empty), `blob6` duration bucket (`lt10s`, `10_30s`, `30_60s`, `1_3m`, `gte3m`), `double1` recipe version. `structure_changed`: a signed-in page gave nothing although it showed a card or the bank had been read before.

### Wallet check (`/v1/wallet-check`, #1618)

A browser where the wallet check was switched on by hand posts one line per check: product version, finished or not, and a count per fixed rule code. What the rules are, and how it is used: `docs/WALLET_CHECK.md`. Web wallet origins only (`chrome-extension://` is refused); `204` on success, `400` for any key, rule or value outside the allow-list of `src/walletCheckReport.js` (both sides use it), `413` over 512 bytes. No credential, and nothing that says who sent it. The network address is not stored: as on other routes, its salted daily hash keys the rate limiter. The log line holds time, route and status, nothing from the body.

One data point per accepted line: `index1` and `blob1` = `wallet_check`, `blob2` product version, `blob3` finished (`yes`, `no`), `blob4` the counts as `<rule>=<n>` joined by commas (empty when unfinished).

The origin check stops other web pages, not a script that sends any `Origin`. Such a script could open one false issue a day (a new one is opened at most every 24 hours), comment on it or close it, make a version read as checked in the weekly report, or push the real checks out of the 1000 newest lines that are read. It cannot read anything, and a version newer than any the live site has served is ignored, so an invented version cannot outrank the real ones. The last result in the owner's browser is the one to trust.

The hourly Cron Trigger runs `runWalletCheck` (`gateway/src/walletCheck.js`). It notes the version in `https://cardybara.dev/version.json` in KV (`wallet-check-versions`: version and time first seen, 35 days), then takes the latest finished check of the newest version that is not newer than the live one (after a rollback, the older version counts) and opens, updates or closes the issue `Wallet check: a rule failed on a real wallet` (labels `P0`, `bug`, `owner-reported`). One check acts once. A repeat adds a comment and puts the newest failing version in the issue's text. A new issue is opened at most once in 24 hours; a failure inside that time waits. A failure stands for 20 hours against a healthy check of the same version, so a second browser cannot hide it. The issue is found by its title among those labelled `owner-reported`, so the other labels may change. An unfinished check opens and closes nothing, a healthy check of an older version than the one that failed closes nothing, and an issue closed by hand is opened again only by a new failing check. It uses the alert check's tokens; without them, or before a live version is known, it judges nothing. Log lines: `{"walletCheck":{"action":...}}`, `live_version_unreadable`, `live_version_unknown`.

**Deploy order:** a new rule code needs the gateway first, then the web build.

### Baseline report

`scripts/assistant-baseline.mjs` turns raw data points into per-week answer-success, repair and fallback rate, p50/p95 duration, tokens and USD per answered turn, and into **proposed** targets for the owner's table in #256 (#478). It reads a file or stdin, holds no token and makes no network call; the owner/ops step is to run the query and save its JSON. This query returns one row per agent-route data point (tool requests and errors included, because they cost tokens), each carrying its sampling weight `_sample_interval`; the script applies that weight to every count, rate, quantile and cost:

```sql
SELECT timestamp, _sample_interval, double12 AS answered, double8 AS repaired, double9 AS fallback, blob6 AS error,
  double5 AS prompt_tokens, double6 AS completion_tokens, double7 AS duration_ms
FROM cardybara_agent_metrics WHERE blob1 = 'agent' AND timestamp > NOW() - INTERVAL '35' DAY
ORDER BY timestamp LIMIT 100000 FORMAT JSON
```

```sh
node scripts/assistant-baseline.mjs rows.json [--min-turns 20] [--turns-per-conversation 3] [--input-usd-per-mtok 0.6 --output-usd-per-mtok 2.4] [--json]
```

- A turn is an agent request that ended with an answer or an error code (as in the alert check). Answer success = answered / turns; repair and fallback rate are over answered turns; p50/p95 are over answered turns.
- Tokens and USD per answered turn count every agent request in the week (a `tool_request` and a failed request spend tokens too), divided by answered turns. Prices default to the gateway's `PRICE_*` defaults (0.6 / 2.4 USD per million input / output tokens), and `docs/GATEWAY.md` "Price and limits" is where they are checked against the provider.
- The data point has no conversation id by design, so **cost per conversation** is a proxy: USD per answered turn times `--turns-per-conversation` (default 3, an assumption to replace with the owner's figure). The output states it.
- A week with fewer than `--min-turns` turns (default 20) is listed but not used. Proposals pool the weeks that qualify: success floor (the lower of 95% and observed minus 2 points), repair and fallback ceilings (double the observed rate, at least 5%, as the alert check), p95 ceiling (1.5 times observed) and a USD-per-conversation ceiling (1.5 times observed, with the conversations the monthly budget then covers). They are proposals; the owner sets the real targets in #256.

Deployed with the binding on 2026-11-16 (code version `95179795`; setting `CF_ACCOUNT_ID` made version `1e8803f6` with the same code; #371). The three queries above were run that day against the live dataset after one synthetic turn (a throwaway invite code `m371`, revoked afterwards, and a made-up one-card wallet): each returned one row, and the full data point held only the code id, route, version, prompt hash, snapshot id, model, `list_cards:1` and counts, no question, answer or wallet value. The SQL API answers within about a minute of a write; a new dataset appears in `SHOW TABLES` with its first point.

## Alerts and switches

### Hourly alert check

A Cron Trigger (`7 * * * *` in `gateway/wrangler.jsonc`) runs the Worker's `scheduled` handler (`gateway/src/alerts.js`). It is a handler of the gateway Worker, not a second Worker: it needs the `UsageLedger` and KV bindings directly (a second Worker would need cross-script Durable Object bindings), and it reports the version id of the code it runs with.

Each run reads the last hour, the 7 days before it, for `errors` and `accounts` the last 24 hours and 7 days, for `repair` and `fallback` the last 24 hours, 7 days and 28 days with the baseline before each, and for `latency` the last hour, 24 hours and 7 days with the baseline before each, from the metrics dataset through the Analytics Engine SQL API (sampling corrected with `_sample_interval`), and the month-to-date spend from `UsageLedger`. A turn is an agent request that ended with an answer or an error code; a request that only asked the extension for wallet tools is not counted.

| Signal | Breach when | Needs |
| --- | --- | --- |
| `budget_day` | everyone's spend in the UTC day is at least `budgetDayPercent` (80) percent of the daily budget (#1585). This and the next three judge the UTC day the last hour was in, so the first check after midnight judges the whole day that ended; the figures are counts and percentages, never who. What to do: compare `clients` with the usual number; many people is growth (raise the budget with `set-caps --daily-usd` after the owner agrees), few is heavy use (next row); `assistantOff` stops the assistant at once | the ledger |
| `heavy_use` | at least one client reached `heavyUsePercent` (50) percent of its own daily line, or an account of its monthly line. It says how many (20 means at least 20) and the highest percentage. What to do: usually nothing, their own line holds; if it repeats and is not a real user, lower the line with `set-caps --client-daily-usd` | the ledger |
| `stopped` | at least one client was refused at its own line (`client_requests`, `client_tokens`, `client_day`, `account_month`), counted once per line and day however often it retried. What to do: if it is ordinary use, raise that line; if not, the line did its job | the ledger |
| `stopped_total` | at least one client was refused because everyone together reached `daily_budget` or `monthly_budget`. More serious than `stopped`: ordinary users are affected. What to do: look at `heavy_use` for a cause, ask the owner to raise the budget if the use is real, or leave it until the reset (00:00 UTC, or the 1st). While the month is spent and nobody was refused yet today, this and `stopped` read unknown, so an open incident stays open | the ledger |
| `budget` | month-to-date spend is at least 80% of the monthly budget (the KV `monthlyBudgetUsd` or `MONTHLY_BUDGET_USD`) | the ledger |
| `errors` | error rate is at least 5% over the first of these windows with at least 20 turns: the last hour, the last 24 hours, the last 7 days | at least 20 turns in one of the windows; below that in all three it is `unknown` |
| `repair` | repair rate is at least double its mean over the baseline before it (and at least 5%, so a mean of zero does not make one repair an incident), over the first of these windows with at least 20 turns: the last hour against the 7 days before, the last 24 hours against the 7 days before, the last 7 days against the 28 days before, the last 28 days against the 84 days before | at least 20 turns in one of the windows and at least 20 in its baseline; fewer in every window, or a baseline below 20, is `unknown`, never `ok` |
| `fallback` | the same for the fallback rate | the same |
| `latency` | the p95 of `duration_ms` (`double7`, the whole request including the streamed answer) over the turns of the first of these windows with at least `minTurns` (20) turns is at least `latencyP95FloorMs` (15000 ms) and at least `latencyP95Ratio` (1.5) times the p95 of the baseline before it: the last hour against the 7 days before, the last 24 hours against the 7 days before, the last 7 days against the 28 days before (#901). The figures are the window, both p95s in ms, the thresholds and both turn counts | at least 20 turns in one of the windows and at least 20 in its baseline; fewer in every window, a baseline below 20, or no p95, is `unknown`, never `ok`. Its query group counts toward `blind` like the other metrics queries |
| `silence` | the last 3 hours had no turns at all while the 7 days before averaged at least `minHourlyTurns` (5) turns per hour; `ok` as soon as there is a turn | a prior week at or above that level, so low beta traffic never raises it |
| `push` | over the last hour the push sender (metrics route `push`, one point per run) either left a reminder overdue by at least `pushOverdueHours` (1) in every run (the smallest oldest-overdue age is at least that, so at least four runs in a row), or every run sent nothing and had at least one failure | at least one push run in the last hour; with no push points in the last hour (or none in the last 3 hours) it is `unknown`, never `ok`, because a silent sender cannot be told from a quiet one |
| `accounts` | of the account, Plaid and web push subscription routes' requests in the first window (last hour, then last 24 hours, then last 7 days) with at least `accountMinRequests` requests (`blob1` `account`, `plaid` or `webpush`, counted together), at least `accountErrorPercent` (5) percent answered 5xx (`503 push_unavailable` and `503 push_capacity` included); 4xx answers (wrong code, wrong password, rate limit, `push_daily_limit`) never count; the incident body names that window's routes with the most 5xx (fixed route names, counts) and nothing else | at least `accountMinRequests` (20) requests in one of the windows; fewer in all three is `unknown`, never `ok` |
| `purge` | the hourly purge of expired account rows (metrics route `purge`, one point per run) had at least one failed table in every run of the last 3 hours (D1 rejecting the statements: schema drift after a migration, a binding change), or one and the same table deleted the per-run cap of 500 rows in every run of the last 24 hours (the backlog grows faster than the purge). The figures are run counts, the names of the capped tables (fixed table names) and the cap | at least one purge point in the last 24 hours; with none (before the deploy, or the trigger stopped), or an unreadable query, it is `unknown`, never `ok`. A day without a cap breach but no run in the last 3 hours is `unknown` too |
| `mail` | sign-in code mails sent this UTC calendar month (`mails_sent` of the account points, from the 1st 00:00 UTC) are at least `mailMonthlyPercent` (80) percent of `mailMonthlyIncluded` (3000, the mails a month Workers Paid includes for Email Sending; Accounts, "Price and limits"). The figures are the month, the count, the percentage and the thresholds only. What to do: look for a sign-up burst in the account points (`signup` and `forgot` per hour, the month-to-date query above); if it is abuse, tighten `RATE_LIMITER` or the per-email code limit (`CODE_SENDS_PER_HOUR` in `gateway/src/accounts.js`). Going past the included quota costs US$0.35 per 1,000 mails: that is a spend decision for the owner, not something the alert or an agent changes. The unpublished daily quota is not covered: a day that hits it shows as `mail_failed` | the mail query readable and a row returned; an unreadable query or a missing row is `unknown`, never `ok`, and counts toward `blind` like the other metrics queries |
| `plaid_slots` | Plaid Items used (every Item ever created, as the trial counts them: rows of D1 `plaid_items_created` plus `plaidItemsBefore`, never fewer than the rows of `plaid_items`) are at least `plaidSlotsPercent` (80) percent of `plaidItemLimit` (20, the personal free trial's connections, `PLAID_PLAN.md`; set it in KV `settings.alerts` when the plan changes), or any `plaid_limit` refusal (`429` of `POST /v2/plaid/link` or the exchange; Plaid points with `blob3` = `plaid_limit`) was recorded in the last 24 hours (#861). The count is two aggregate queries (`SELECT status, COUNT(*) AS n FROM plaid_items GROUP BY status` and `SELECT COUNT(*) AS n FROM plaid_items_created`, `countItems` in `gateway/src/plaid.js`): the figures are the used and held counts, the used percentage, the counts per status (`ok`, `login_required`, `pending_disconnect`, `error`, `revoked`; any other stored status as `other`), the refusals and the thresholds; never an item id, user id, institution or token, and no Plaid API is called. Removing an Item frees no slot on the trial (`/item/remove` does not give it back), so disconnecting does not help; Items in `login_required` or `error` also stop their cards from updating. What to do: ask users with `login_required` Items to reconnect (update mode uses no new slot); raising the Plaid plan is the owner's spend decision, not something the alert or an agent changes | the `DB` binding and the Plaid secrets `PLAID_CLIENT_ID` and `PLAID_SECRET`; without them, or when the count fails, it is `unknown`. A count under the threshold whose refusal query could not be read is `unknown` too; that query counts toward `blind` like the other metrics queries, the D1 count does not |
| `abuse` | in the last hour the account routes' (`blob1` `account`) answers with `blob3` `invalid_credentials`, `code_invalid`, `account_locked`, `too_many_codes` or `rate_limited` add up to at least `abuseHourly` (50, KV `settings.alerts`), or any `webhook_invalid` answer was recorded on the Plaid routes (`blob1` `plaid`; a forged or mis-signed webhook; one is enough). The per-email lock (5 failures in 15 minutes) stops one address, not guessing spread over many, and nothing else tells the operator (#916). The incident body has the sum, the count per fixed code of `ACCOUNT_ERRORS` and the threshold, nothing else; nothing new is recorded. What to do: check whether the burst comes from one route (sign-in vs code vs webhook: the account points' `blob2` and `blob3`, Metrics), then tighten `RATE_LIMITER` or the per-email limits in `gateway/src/accounts.js`, or switch the route off (Switches); rotating the Plaid webhook verification is the owner's step, not the alert's or an agent's | the metrics query; an unreadable query is `unknown` (and counts toward `blind` with the other metrics queries). No refusals in the hour is `ok`, since a quiet hour is the normal case |
| `sync_refused` | in the first of these windows with at least `syncMinPushes` (1) wallet pushes (`PUT /v2/account/wallet`: `blob1` `account`, `blob2` `sync_push`): the last hour, the last 24 hours, the last 7 days, any answer `422 invalid_document` (`blob3`), or at least `syncTooLarge` (3, KV `settings.alerts`) answers `413 too_large`. Both mean a user's sync is stuck until something changes (#1065). `invalid_document` is how a deploy gap shows: a web-channel client whose wallet format moved ahead meets a gateway whose `walletSchema.js` does not accept it yet, so every synced device fails on each push; `too_large` is a wallet past `WALLET_MAX_BYTES`. The incident body has the window, the push count, the count per code and the threshold, nothing else; nothing new is recorded. What to do: for `invalid_document`, check whether the latest green `main` changed the wallet format and deploy the gateway (owner/ops step, Release), or fix the client change; a format change is fixed forward, never rolled back; for `too_large`, find out whether the wallet legitimately outgrew `WALLET_MAX_BYTES` (a client change to what is stored, or a limit decision for the owner) | the metrics query and at least `syncMinPushes` wallet pushes in one of the three windows; fewer in all three (no one synced) or an unreadable query is `unknown`, never `ok`, and an unreadable query counts toward `blind` like the other metrics queries |
| `bank_reads` | per bank, over the last 24 hours of `health` points: `structure_changed` plus `partial` are at least `bankReadPercent` (30) percent of the reads that reached the page (`ok`, `partial`, `structure_changed`, `no_data`; `needs_login` and `cancelled` are left out), with at least `bankReadMinReads` (5) of them. One incident per bank, titled `Assistant alert: bank_reads <bank>`; a bank below the minimum is `unknown`, so its incident stays as it is. The reports are unauthenticated, so treat a spike as a prompt to check the page, not as proof. |
| `blind` | for at least `blindHours` (6) hours in a row the check had `GITHUB_TOKEN` but could not read its sources: no `ANALYTICS_SQL_TOKEN` (`sql_token_missing`) or no `CF_ACCOUNT_ID` (`account_id_missing`), the ledger's use per client could not be read (`usage_unreadable`), every metrics query failed (`metrics_unreadable`: the hour, longer-window (errors, repair/fallback, accounts), push, accounts, purge, mail, `plaid_limit` refusal, latency, abuse and sync_refused queries, all twelve groups, unreadable), or the `UsageLedger` was unreadable (`ledger_unreadable`). The incident body names the sources and the hours only. One failed query among readable ones is not blind | the KV binding `INVITES`: the start of the streak is kept under `alerts:blind-since`, written when a streak starts and deleted when it ends; a shorter streak, or a KV read or write that fails, is `unknown`. A run that reads its sources is `ok` |

**Longer windows (#773).** At beta traffic an hour rarely has 20 turns or 20 account requests, so `errors` and `accounts` (the two absolute-rate signals) fall back to the last 24 hours and then the last 7 days, using the first window that reaches the same minimum, with the same thresholds. A busy hour still decides on its own. `repair` and `fallback` have their own longer windows, each with a longer baseline (below). The verdict's figures and the incident body say which window decided (`window: 1h`, `24h` or `7d`) and its count (`turnsLastHour`, `turnsLast24Hours`, `turnsLast7Days`; `requests…` and `serverErrors…` for `accounts`). The longer windows use the same turn condition (`TURN` in `gateway/src/alerts.js`) and route condition as the hourly queries, every count weighted by `_sample_interval`, with `<24 or 168>` hours:

```sql
SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * IF(blob6 != '', 1, 0)) AS errors
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
AND timestamp > NOW() - INTERVAL '<24 or 168>' HOUR

SELECT SUM(_sample_interval) AS requests, SUM(_sample_interval * IF(double1 >= 500, 1, 0)) AS server_errors
FROM cardybara_agent_metrics
WHERE blob1 IN ('account', 'plaid', 'webpush')
AND timestamp > NOW() - INTERVAL '<24 or 168>' HOUR
```

The route list for `accounts` is the hourly route query over the same window. No new threshold: `minTurns` and `accountMinRequests` apply to every window.

**Repair and fallback over longer windows (#823).** `repair` and `fallback` compare a rate with its own mean before it, so each longer window has a longer baseline: when the hour has fewer than `minTurns` turns, the last 24 hours (`W` = 24) are judged against the 7 days before them (`B` = 168), then the last 7 days (`W` = 168) against the 28 days before (`B` = 672), then the last 28 days (`W` = 672) against the 84 days before (`B` = 2016). The first window with at least `minTurns` turns decides; its baseline must also have at least `minTurns` turns, or the verdict is `unknown` (this applies to the hourly window and its prior week too). Same `TURN` condition, counts weighted by `_sample_interval`, same `rateMultiple` and `minRatePercent` on every window. The figures name the window (`window: 1h`, `24h`, `7d` or `28d`), the rate (`ratePercent`), the baseline mean (`weekMeanPercent` for the hour, `baselineMeanPercent` otherwise) and both turn counts (`turnsLast24Hours` and `turnsPrior7Days`, `turnsLast7Days` and `turnsPrior28Days`, `turnsLast28Days` and `turnsPrior84Days`). Analytics Engine keeps 90 days, so the 84-day baseline of the 28-day window only holds the 62 days still kept; the mean is over the turns it has. Window and baseline:

```sql
SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * double8) AS repaired, SUM(_sample_interval * double9) AS fallbacks
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
AND timestamp > NOW() - INTERVAL '<W>' HOUR

SELECT SUM(_sample_interval) AS turns, SUM(_sample_interval * double8) AS repaired, SUM(_sample_interval * double9) AS fallbacks
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
AND timestamp > NOW() - INTERVAL '<W + B>' HOUR AND timestamp <= NOW() - INTERVAL '<W>' HOUR
```

**Latency (#901).** `latency` uses the quiet-hour rule of `repair` and `fallback` without the 28-day window (the issue asks for the hour, then 24 hours, then 7 days): the first window with at least `minTurns` turns decides, and its baseline needs `minTurns` turns too, or the verdict is `unknown`. A breach needs both conditions: the window's p95 is at least `latencyP95FloorMs` **and** at least `latencyP95Ratio` times the baseline's p95. The thresholds and why:

- `latencyP95Ratio` 1.5: the p95 ceiling `scripts/assistant-baseline.mjs` proposes (1.5 times the observed p95), so the alert and the proposed target in #256 agree; a smaller step is within week-to-week noise at beta traffic.
- `latencyP95FloorMs` 15000: a fast baseline that gets 50% slower (4 s to 6 s) is still a quick answer and not an incident; from 15 s a slow answer is something a user notices. It is well under the provider timeout (`PROVIDER_TIMEOUT_MS`, 180 s), which would show as `provider_timeout` errors instead.
- `minTurns` 20: shared with `errors`, `repair` and `fallback`, so one quiet number decides when every turn-based signal can be judged; a p95 over fewer turns is one or two slow answers.

The same names are on the weekly report's latency line (Weekly report). Same `TURN` condition, the p95 weighted with `quantileWeighted(0.95, double7, _sample_interval)` as in the weekly report, `<W>` = 1, 24 or 168 and `<B>` = 168, 168 or 672. Window and baseline:

```sql
SELECT SUM(_sample_interval) AS turns, quantileWeighted(0.95, double7, _sample_interval) AS p95
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
AND timestamp > NOW() - INTERVAL '<W>' HOUR

SELECT SUM(_sample_interval) AS turns, quantileWeighted(0.95, double7, _sample_interval) AS p95
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
AND timestamp > NOW() - INTERVAL '<W + B>' HOUR AND timestamp <= NOW() - INTERVAL '<W>' HOUR
```

Defaults are in code (`DEFAULT_THRESHOLDS`); KV `settings.alerts` overrides each one: `{"alerts":{"budgetPercent":80,"budgetDayPercent":80,"heavyUsePercent":50,"errorPercent":5,"rateMultiple":2,"minRatePercent":5,"minTurns":20,"minHourlyTurns":5,"pushOverdueHours":1,"accountErrorPercent":5,"accountMinRequests":20,"blindHours":6,"mailMonthlyPercent":80,"mailMonthlyIncluded":3000,"plaidSlotsPercent":80,"plaidItemLimit":20,"latencyP95FloorMs":15000,"latencyP95Ratio":1.5,"abuseHourly":50,"syncTooLarge":3,"syncMinPushes":1,"bankReadPercent":30,"bankReadMinReads":5}}`. A value that is not a positive number is ignored and logged (`latencyP95FloorMs` up to 600000, the counts up to 100000, `abuseHourly` up to 1000000, the rest up to 100).

### Incident flow

- A breach opens one GitHub issue per signal, titled `Assistant alert: <signal>`, labelled `agent-incident` and `P1`. The body holds the aggregates that tripped it, the checked time, the Worker version id with its commit (`Worker version: <id> (commit <sha>)`, or `(untagged)`; see the version tag in Deploy, #854) and a link to this section. Never a client id, a question or per-turn data. If an incident for the signal is already open, the check comments on it instead of opening another: once per hourly check while a breach decided on the last hour lasts, but at most once a day (no comment while the issue was updated less than 23 hours ago, to allow for cron drift) while the breach is decided on the UTC day (`budget_day`, `heavy_use`, `stopped`, `stopped_total`) or a 24-hour, 7-day or 28-day window, since that window barely moves from one hour to the next, and for `blind`, so a dead token does not post 24 comments a day.
- The next check where the signal is healthy comments "Healthy again" and closes the issue. "Healthy" follows the same window rules: for `errors`, `accounts`, `repair`, `fallback` and `latency` it is the first window with enough turns or requests (and, for `repair`, `fallback` and `latency`, a baseline with enough turns), so a quiet hour never closes an incident opened on a longer window (it is `unknown`, or the longer window still breaches). A signal that cannot be judged (fewer than 20 turns in every window or in the baseline, a quiet prior week for `silence`, or the source could not be read) neither opens nor closes anything.
- What to do: `budget` is the spend guard (raise the cap with `set-caps --yes` only if the spend is expected; `assistantOff` below stops the assistant at once); `accounts` means sign-in, wallet sync, Plaid card refresh or reminder subscription is failing on the server side (read `wrangler tail`, check D1 and Email Sending for the account routes, Plaid status for the Plaid ones, and the VAPID secrets, KV, `UsageLedger` and `MAX_PUSH_DEVICES` for the `webpush` ones, compare by version id after a release and roll back); `push` means reminders are not leaving (a broken VAPID key or subscription store, the push service rejecting every send, or the Cron Trigger not running): read `wrangler tail` for the `*/15` run and the push data points (Metrics), fix the cause, nothing is retried by the alert; `purge` means expired sessions, codes and sign-in counters are piling up in D1: for failed tables read `wrangler tail` for the hourly run's `{"purge":...}` line (a table marked `failed`) and check the latest D1 migration and the `DB` binding; for a capped table, read the purge points (Metrics) to see how far behind it is, and raise `PURGE_PER_TABLE` or find what creates the rows; `silence` means turns stopped being recorded (a deploy that throws before the agent route, a broken binding, a client that cannot reach the gateway): check the latest deploy and `wrangler tail`, and roll back by version (Release); `errors` and `fallback` after a release: compare by `version_id` (Metrics) and roll back (Release); `repair` points at a prompt or model change; `latency` means answers got slower: compare p95 by `version_id` and model (the "p95 duration by route" query in Metrics), check `forceModel` and the provider's status, and roll back a release that caused it (Release); a slower model the owner chose on purpose is fixed by raising `latencyP95FloorMs` in KV `settings.alerts`, not by the alert; `blind` means every other signal is switched off without a word (their verdicts are `unknown`): for `sql_token_missing` or `metrics_unreadable` check that the Cloudflare API token for `ANALYTICS_SQL_TOKEN` has not expired or lost Account Analytics: Read and set it again with `scripts/gateway-set-alert-secrets.sh` (below), for `account_id_missing` set the secret `CF_ACCOUNT_ID`, for `ledger_unreadable` read `wrangler tail` for the `UsageLedger` Durable Object.
- The Worker sends no push notification, and nothing is rolled back automatically.

Live since 2026-11-16 (#371): both Cron Triggers are deployed, the secret `CF_ACCOUNT_ID` is set (not a credential) and the labels `agent-incident` and `P1` exist. Optional var `GITHUB_REPO` (default `stl00/Cardybara`). Without the two tokens the check logs what is missing (`github_token_missing`, `sql_token_missing`) and does nothing; without the SQL one it still checks the budget.

Owner step, once: create a fine-grained GitHub token with Issues: write on this repository only and a Cloudflare API token with Account Analytics: Read, put them in a local env file as `GATEWAY_GITHUB_TOKEN=` and `GATEWAY_ANALYTICS_SQL_TOKEN=`, then run the line below. It pipes each value straight to `wrangler secret put` (`GITHUB_TOKEN`, `ANALYTICS_SQL_TOKEN`) and prints only the names; a name missing from the file is skipped.

```sh
CARDYBARA_ALERT_SECRETS=/path/to/.env.local scripts/gateway-set-alert-secrets.sh
```

### Weekly report

The same hourly Cron Trigger also runs `runWeeklyReport` (`gateway/src/weekly.js`, #774): no Cron Trigger or Worker of its own. Once per ISO week (the first hourly run on or after Monday 00:00 UTC) it posts one comment, on the previous ISO week, to the open issue titled `Assistant weekly report`, opening it if none is open. The issue is labelled `infra`, not `agent-incident` (that label is for incidents). Each comment starts with `<!-- weekly-report:<ISO week, e.g. 2026-W48> -->`; a run that finds that key among the issue's latest 10 comments does nothing and runs no query, so a second run in the same week posts nothing.

A comment holds, for Monday 00:00 to the next Monday 00:00 UTC, every count weighted by `_sample_interval`:

- agent turns (the alert check's turn: an answer or an error code), error, repair and fallback rates over those turns;
- the five most frequent error codes (`blob6`) with counts; a code not matching `^[a-z_]{1,40}$` is counted as `other`;
- model calls per turn: `double2` summed over every agent request of the week (tool-request rounds included), divided by turns;
- agent latency (#882): p50 and p95 of `duration_ms` (`double7`) over the week's turns and over the week before, each `quantileWeighted(q, double7, _sample_interval)`: `Agent latency: p50 <ms> ms, p95 <ms> ms over <n> turns; week before p50 <ms> ms, p95 <ms> ms over <n> turns`, and `n/a (<n> turns, under <minTurns>)` for a week with fewer than `minTurns` turns (KV `settings.alerts`, default 20, as the alert check), then the thresholds of the hourly `latency` alert by the same names (#901): `; alert latency at p95 >= <latencyP95FloorMs> ms (latencyP95FloorMs) and >= <latencyP95Ratio>x baseline p95 (latencyP95Ratio), minTurns <minTurns>`;
- month-to-date spend from `UsageLedger` and the monthly budget at the time of the run, and spend per turn as that spend over the month-to-date turns (both routes' spend, agent turns only);
- use per person (#1585), from the ledger's day summaries, which hold no ids: the week's spend, the highest total of one person in a day, and people stopped per line, summed per day (someone stopped on two days counts twice): `Use per person: $<n> in all over <n> of 7 days recorded, highest by one person in a day $<n>; people stopped, summed per day: client_requests <n>, …`, `no day recorded` before the deploy that adds it, `n/a` when the ledger cannot be read;
- push sender runs, sent, failed and expired (`blob1` = `push`);
- purge runs of expired account rows (`blob1` = `purge`), rows deleted per table (fixed table names), runs with a failed table and runs where a table hit the per-run cap;
- sign-in code mails (#860): `mails_sent` of the account points summed over the week and from the start of the month to the time of the run, against the included monthly quota (`mailMonthlyIncluded` of KV `settings.alerts`, default 3000) and as a percentage of it: `Sign-in code mails: <week> last week, <month> month to date <YYYY-MM> of <included> included (<percent>%)`, numbers only;
- stored wallet size (#1066): the largest and the p95 stored wallet of the week against `WALLET_MAX_BYTES` (the gateway's own variable, default 524288), as a percentage of the cap, from the `sync_push` points that wrote a size (`double4` > 0): `Stored wallet size: largest <bytes> bytes (<percent>% of the <cap> byte cap), p95 <bytes> bytes (<percent>%) over <n> wallet writes`, `Stored wallet size: no wallet writes` when the week has none (never zeros), and `; FLAG: ...` appended when the largest wallet is at least 75% of the cap, as an early warning before pushes fail with `too_large` (the `sync_refused` alert). Query `walletSize`: `SELECT SUM(_sample_interval) AS writes, MAX(double4) AS largest, quantileWeighted(0.95, double4, _sample_interval) AS p95 FROM cardybara_agent_metrics WHERE blob1 = 'account' AND blob2 = 'sync_push' AND double4 > 0 AND <week> FORMAT JSON`. Numbers only. Read apart from the others: if it fails the line is `Stored wallet size: n/a` and the rest of the report still posts. Points written before the deploy that adds `wallet_bytes` read 0 and do not count, so the line fills from the first week after that deploy;
- Plaid Items (#861): Items used (every Item created, as for the `plaid_slots` alert) and held now (rows of `plaid_items`), counted when the report runs, against `plaidItemLimit` of KV `settings.alerts` (default 20), the counts per status, and the `plaid_limit` refusals of the week (Plaid points with `blob3` = `plaid_limit`): `Plaid Items: <used> used of <limit> limit (<percent>%), <held> held, by status ok <n>, login_required <n>, pending_disconnect <n>, error <n>, revoked <n>; <n> plaid_limit refusals last week`, numbers and fixed status names only; without the `DB` binding or the Plaid secrets, or when the count fails, `Plaid Items: n/a (no DB or Plaid keys, or the count failed); <n> plaid_limit refusals last week`. The used count is what the plan counts; the held count only what is still connected;
- bank reads (#1132): per bank, the week's `health` points by outcome: `Bank reads (connector read-health reports):` then `- <bank>: <n> reads, ok <n>, partial <n>, structure_changed <n>, needs_login <n>, cancelled <n>, no_data <n>`; `none` without reports, `n/a` when the query fails;
- wallet check (#1618): `Wallet check (real wallet, codes and counts only):` then the number of finished checks with the latest version and its broken rules, unfinished ones, and `- not run for version <v>` for each version that passed 24 hours live in the week without any check (`not finished for version <v>` when it only has unfinished ones). Without a finished check it says that nothing is known. Versions replaced within 24 hours are only counted. `n/a` when the query or KV fails;
- requests and 5xx per account, Plaid and web push route, by the fixed route names of `ROUTE_NAMES` in `gateway/src/metrics.js` (any other name is dropped);
- client channels and builds (#881): agent turns of the week per `client_channel` and `client_build`, the five most frequent builds per channel, then the rest as `other` and the unrecognised as `unknown`, e.g. `Clients: extension 0.9.3 12, 0.9.2 3, unknown 4; web 1b73d31 9` (`Clients: none` without turns). Only the three channel words and builds of the `client_build` shape reach the line; points from before #881 count as channel `other`, build `unknown`;
- KV switches (#882), read from KV `settings` when the report runs and checked by `parseSwitches` as a request would (see "KV switches"): `Switches: assistantOff on|off, forceModel <name>|none, disabledTools <names>|none`. A model shows only when it is in `ALLOWED_MODELS` and a tool name only when it matches the switch's tool-name rule; an ignored (invalid) switch shows as `invalid` after its key, never its value. A disabled name that is not a current tool (wallet or public, `agentTools` in `src/walletAgent.js`) is followed by `(not a current tool)`, so a stale entry is visible. When `assistantOff` is on or `disabledTools` is not empty the line ends with a pointer to "KV switches" here and `node scripts/gateway-settings.mjs clear-switch <name>`. If KV cannot be read the line is `Switches: n/a` (logged as `switches_unreadable`) and the rest of the report still posts;
- tool use (#902): `Tool calls (turns / calls): plan_trip 3 / 3, find_benefits 12 / 15 (disabled), other 1 / 2`. Query `tools`: `SELECT blob7 AS tool_counts, SUM(_sample_interval) AS turns ... WHERE <TURN> AND blob7 != '' AND <week> GROUP BY tool_counts`; the `name:count,...` blobs are parsed in code, calls = count summed over turns and turns = turns that ran the tool, both weighted by `_sample_interval`. Only names of current tools (`agentTools`) are kept, any other name folds into one `other` row; sorted by calls, at most 12 rows, `none` when no turn ran a tool; a tool in KV `disabledTools` is followed by `(disabled)`, so a switched-off tool that is still being asked for shows. Tool names and counts only, never arguments or results. This query is read apart from the others: if it fails the line is `Tool calls (turns / calls): n/a` (logged as `tools_unreadable` when the tool list cannot be read) and the rest of the report still posts;
- tokens per turn (#938): input and output tokens per turn, per model, for the reported week and the week before: `Tokens per turn (in / out): deepseek-flash 5200 / 310 over 14 turns; week before 4800 / 300 over 9 turns`. Queries `tokens` and `tokensPrev`: `SELECT blob5 AS model, SUM(_sample_interval * double5) AS input, SUM(_sample_interval * double6) AS output ... WHERE blob1 = 'agent' AND <week> GROUP BY model`. The sums cover every agent request, tool-request rounds included, the same scope as `modelCalls`, because every request is spend; they are divided by the week's turns (the `turns` query; the week before uses the turns of the `latencyPrev` query), so a prompt or tool change that makes a turn use more tokens shows week by week, not only in the month-to-date spend. Only model names in `ALLOWED_MODELS` are named, any other value folds into `other`; a week below `minTurns` (KV `settings.alerts`, default 20) reads `n/a (<n> turns, under <minTurns>)`. These queries are read apart from the others: if either fails the line is `Tokens per turn (in / out): n/a` and the rest of the report still posts. It adds no recorded field, so `PRIVACY.md` is unchanged;
- refusal codes (#915): the 4xx answers of the account, Plaid and web push points that carry an error code, per family: `Refusals (account / plaid / webpush): account invalid_credentials 12, account_locked 2, stale_revision 4; plaid link_expired 1; webpush none`. Query `refusals`: `SELECT blob1 AS family, blob3 AS code, SUM(_sample_interval) AS count ... WHERE blob1 IN ('account', 'plaid', 'webpush') AND double1 >= 400 AND double1 < 500 AND blob3 != '' AND <week> GROUP BY family, code`. Per family the five most frequent codes of `ACCOUNT_ERRORS` (`gateway/src/metrics.js`), sorted by count; the rest, the `other` the gateway writes itself and any code not in that list fold into `other`; `none` for a family without refusals. Counts and fixed codes only. This query is read apart from the others: if it fails the line is `Refusals (account / plaid / webpush): n/a` and the rest of the report still posts. It adds no recorded field, so `PRIVACY.md` is unchanged;
- the Worker version ids (`blob2` of `agent` and `chat` points) seen in the week;
- `Running version: <id> (commit <sha>)`: the version id and commit tag (`CF_VERSION_METADATA`, see Deploy) of the Worker that posts the comment, at the time of the run; `untagged` when the version has no tag or its tag does not match `^[0-9a-f]{7,40}(-dirty)?$` (such a tag never reaches the comment), `unknown` for an id not shaped like a version id;
- cumulative agent turns since 2026-11-17 to the end of the week, and, the first week it reaches 50 (the turns before the week were under 50), the line `50-turn threshold for the target re-read (#715) reached`. Analytics Engine keeps 90 days, so from mid-February 2027 the cumulative count only covers the last 90 days.

Only numbers, fixed route and table names, codes of that shape, version ids, commit tags, product versions and client builds of that shape, wallet check rule codes, the three client channel words, switch key names, current tool names and `other` on the tool line, `on`/`off`/`none`/`invalid`, tool names of the switch rule and models in `ALLOWED_MODELS` reach the comment: never a client id, question, answer, card, address or other free text. The queries are `queries()` in `gateway/src/weekly.js`, with the week as `timestamp >= toDateTime('<Monday> 00:00:00') AND timestamp < toDateTime('<next Monday> 00:00:00')`.

Without `GITHUB_TOKEN`, `ANALYTICS_SQL_TOKEN` or `CF_ACCOUNT_ID` it logs `github_token_missing` or `sql_token_missing` and does nothing; if any query or the ledger cannot be read it logs `metrics_unreadable` or `ledger_unreadable` and posts nothing, and the next hourly run tries again. It uses the alert check's tokens; Issues: write is enough. Takes effect after the gateway is deployed.

### Heartbeat

Every signal above, `blind` included, is raised by the hourly Cron Trigger itself. If the trigger stops running at all (a deploy that drops `triggers.crons` from `gateway/wrangler.jsonc`, the Worker failing to start its `scheduled` handler, a revoked or expired `GITHUB_TOKEN` on the Worker), nothing is raised, because the thing that raises alerts is the thing that stopped. So the heartbeat lives outside the Worker: a GitHub Actions workflow (`.github/workflows/ops-heartbeat.yml`, #845) runs daily (and by hand with `workflow_dispatch`) with only the built-in `GITHUB_TOKEN` (`issues: write`) and `scripts/ops-heartbeat.mjs`.

It watches the weekly report: the newest comment carrying `<!-- weekly-report:<ISO week> -->` on any issue titled `Assistant weekly report` (open or closed), the trigger's only regular write to GitHub.

- No weekly report comment ever posted (#964): it reads `GET /v1/version` (same helper and origin as `undeployed` below). If the running Worker is tagged, its `uploadedAt` is more than 9 days ago, and its commit includes the weekly report code (the merge commit of PR #821, `WEEKLY_COMMIT` in the script, is an ancestor of it by the compare API), it opens `Assistant alert: heartbeat` with reason `never_posted` (same labels, and the same once-a-day comment rule). The body names no secret: the Worker has run long enough to post a report and none exists; the likely cause is the owner step of setting the two alert tokens with `scripts/gateway-set-alert-secrets.sh` (see above) or the cron. It is an owner/ops step, not a code fix. Otherwise (version unavailable, untagged, `uploadedAt` missing or newer than 9 days, or a commit from before the weekly report) it logs `heartbeat: none (never_posted)` and does nothing. The first weekly report closes it with "Healthy again". It only fires once `/v1/version` is deployed.
- Newest comment at most 9 days old: nothing to do; an open heartbeat incident gets a "Healthy again" comment and is closed.
- Older than 9 days: it opens `Assistant alert: heartbeat` (labels `agent-incident` and `P1`, as the incident flow), or comments on the open one at most once a day (not while it was updated less than 23 hours ago). The body holds only the dates, the week key and a link here.

When it fires: in the Cloudflare dashboard check the gateway Worker's Cron Triggers (`7 * * * *` and `*/15 * * * *` should be listed; redeploy from `gateway/wrangler.jsonc` if they are gone) and their past events; check that the Worker's `GITHUB_TOKEN` secret is still set and the fine-grained token has not expired or lost Issues: write (set it again with `scripts/gateway-set-alert-secrets.sh`); then read the Worker logs (`wrangler tail` or Workers Logs) for the hourly run's `alerts` and weekly-report lines (`github_token_missing`, `sql_token_missing`, `metrics_unreadable`, `ledger_unreadable` mean the run happened but could not post). GitHub disables scheduled workflows in a repository with no activity for 60 days; re-enable this one from the Actions tab if so.

The same run raises a second signal, `undeployed` (#855): merged gateway changes that are not live. The newest weekly report names the commit the running Worker was built from (`Running version: <id> (commit <sha>)`, see "Deploy"; a `-dirty` tag counts as its commit). The script lists the commits on `main` after it (GitHub's compare API) and keeps those that change a file the gateway bundle includes: anything under `gateway/`, plus the `src/` and `extension-next/` modules `scripts/build-gateway.mjs` bundles (`GATEWAY_FILES` in the script; `tests/ops-heartbeat.test.mjs` builds the bundle and fails when the list and the bundle's inputs differ, so a UI-only change never counts). A `package-lock.json` change (a `jose` bump) is not counted.

- One or more such commits merged at least 7 days before the report was posted (measured from the report, not today, so a deploy made after the report cannot raise a false alarm): it opens `Assistant alert: undeployed` (labels `agent-incident` and `P1`), or comments on the open one at most once a day. The body holds only short commit ids, PR numbers, merge dates, the deployed commit, the week key and a link here.
- The next report shows a commit that includes them: "Healthy again" comment, and the incident is closed.
- Where the commit comes from, in this order (#963): (1) the newest weekly report's `Running version` line; if it gives a commit, that is used and nothing else is asked. (2) Otherwise (no report yet, an `untagged` report, or one from before #854), one unauthenticated `GET /v1/version` on the production gateway (`GATEWAY_ORIGIN` in the script; the `GATEWAY_ORIGIN` env var overrides it for tests), 5 second timeout, no retry. Its `commit` is then used with **today** as the reference date, so the 7-day rule reads "merged at least 7 days ago and not in the running Worker"; the incident body says the commit came from `/v1/version`. Open, comment and "Healthy again" work as for a report.
- Anything else, a `/v1/version` that answers 404 (a Worker from before #962), a network error, non-JSON, `commit: null`, or a commit GitHub does not find on `main` (unknown, or a branch commit `main` does not contain): it logs the reason (`undeployed: none (version_unavailable)`, `untagged`, `commit_not_on_main`, ...) and does nothing; it never closes or opens an incident on that basis.

When it fires: deploy the gateway from a clean `main` with the commit tag ("Deploy"; the next weekly report then shows the new commit and closes the incident), or, when a change is held back on purpose (waiting for a plugin release, a disabled tool), comment on the incident why and until when. It comments again daily while the report still shows the old commit.

The same run raises a third, independent signal, `nightly` (#1092): the scheduled run of `ci.yml` (cron `17 19 * * *`) is the only place the extended checks (the hosted chat checks through the gateway and the privacy negative controls) run on `main`, and a red night used to be silent. It reads the newest completed `ci.yml` runs on `main` with `event=schedule` through the Actions API (`actions: read`, no new permission or secret) and applies this rule:

- Open `CI alert: nightly` (labels `agent-incident` and `P1`) when the newest two completed scheduled runs both concluded `failure`. One red night alone may be a flaky runner, so it waits for the second. The body lists each run's date, short SHA, link and the names of the failed jobs and steps (no log content).
- Also open it when the newest completed scheduled run is more than 72 hours old (the nightly itself stopped, for example a disabled workflow or invalid YAML).
- `cancelled` and `skipped` runs are ignored; with no scheduled run at all it does nothing.
- An open incident gets a "Still failing" comment at most once a day; it is closed with "Healthy again" when the newest completed scheduled run is `success`. One failure after a success opens nothing, and leaves an open incident as it is.
- It runs on its own: a failure reading Actions for this signal is logged and never stops the web or gateway signals, and the other way round.

When it fires: open the linked runs, read the failed job and step names in the incident, and fix or revert on `main`; if the run stopped, check the Actions tab for a disabled workflow (GitHub disables scheduled workflows after 60 days without repository activity) or a workflow file error, then run `ci.yml` by hand with `workflow_dispatch` on `main` to confirm. The incident closes itself after the next green nightly.

The same run raises a fourth, independent signal, `live-eval` (#1102): the daily live assistant eval (`live-evals.yml`) opens an issue only for a regression, so a run that cannot be made (provider outage, revoked or empty `DEEPSEEK_API_KEY`, spend cap, crash) or stops happening was silent. It does nothing unless the repository variable `LIVE_EVALS_ENABLED` is `true`. It reads the completed scheduled `live-evals.yml` runs on `main` and each one's `Live eval` job. A run could not be made when that job failed and its "Open or update the regression issue" step was skipped; a regression runs that step and is not this signal's business.

- Open `Live eval alert: not running` (labels `agent-incident` and `P1`) when the newest two runs could not be made. The body lists each run's date, short SHA, link and failed step name (no log text, no model output).
- Also open it when no scheduled run has run the eval for more than 72 hours.
- Skipped and cancelled `Live eval` jobs are ignored.
- An open incident gets a "Still not running" comment at most once a day; it is closed with "Healthy again" when the newest run was made (good or regression).

When it fires: open the linked runs and read the step summary of "Run the pinned cases on the real model" (it names the provider error category), check the key and balance of the provider account and the `live-evals` environment, and check the Actions tab for a disabled workflow. Then run `live-evals.yml` by hand to confirm (it spends money, within the cap in `evals/live/config.json`); the incident closes after the next scheduled run that is made.

A fifth, independent signal, `live-multiturn` (#1144), watches the weekly multi-turn eval (`live-multiturn.yml`, job `Live multi-turn eval`) the same way and under the same `LIVE_EVALS_ENABLED` switch. A run is made when its "Open or update the regression issue" step ran (the script exited 0 or 1: targets met or missed; a miss has its own `Live multi-turn eval below target` issue) and could not be made when the job failed and that step was skipped (exit 2: provider refusal). It opens `Live eval alert: not running`'s sibling, `Live multi-turn eval alert: not running` (labels `agent-incident` and `P1`), when the newest two scheduled runs could not be made or no scheduled run has run for more than 8 days (the limit of `scripts/check-live-multiturn-fresh.mjs`), comments at most once a day, and closes with "Healthy again" when a run makes its report. On a `pull_request` event it is a dry run like the others.

A pull request that changes the workflow or `scripts/ops-heartbeat.mjs` runs a separate `dry-run` job instead (`issues: read`, `--dry-run`): it reads the same issues and logs the decisions (`heartbeat: none (never_posted)` and `undeployed: none (never_posted)` until the first weekly report) but writes nothing. The script also forces a dry run on any `pull_request` event, whatever the flags. This is the branch's green run before merge, since GitHub only dispatches workflows that are already on the default branch.

### KV switches

Stored in the KV key `settings` beside the caps, read on each request through a 30-second cache (a change takes up to about a minute in KV plus 30 seconds here):

| Switch | Effect |
| --- | --- |
| `disabledTools` (list of tool names) | the tools are removed from the list the model sees; a tool the model still names is rejected by the agent loop |
| `forceModel` (a name in `ALLOWED_MODELS`) | every model call uses this model whatever the client asked |
| `assistantOff` (`true`) | `/v1/chat` answers "temporarily unavailable" in the wallet's language (zh-CN, zh-TW, en-US) with no model call and no charge; it is not counted as an answered turn |

An invalid value (wrong type, a model not in `ALLOWED_MODELS`, a tool name that is not `a-z0-9_`) is ignored, never applied, and logged as `{"switch":"<key>","ignored":"invalid_value"}` without the value.

```sh
node scripts/gateway-settings.mjs switches
node scripts/gateway-settings.mjs set-switch disabledTools find_benefits,get_card_rules
node scripts/gateway-settings.mjs set-switch forceModel deepseek-flash
node scripts/gateway-settings.mjs set-switch assistantOff on        # off to turn it back
node scripts/gateway-settings.mjs clear-switch disabledTools
```

`set-switch` checks the same rules as the gateway and refuses an invalid value; `forceModel` is checked against `ALLOWED_MODELS` in `gateway/wrangler.jsonc`.

## Release (staged, by Worker version)

`scripts/gateway-release.mjs` wraps wrangler so a new gateway build is tested as the exact Worker version that will take traffic, then ramped, instead of replacing the gateway in one step. It is an owner/ops tool: nothing in it runs in CI on pull requests, every step prints what it will run, and any step that acts on a version refuses to run without an explicit version id. Add `--dry-run` to print the steps and stop.

1. `node scripts/gateway-release.mjs upload` uploads a new version at 0% traffic, tagged with the checked-out commit (`wrangler versions upload --tag <12-hex commit>[-dirty]`, the tag of Deploy; `upload --dry-run` prints the command with the tag), and prints its version id.
2. `node scripts/gateway-release.mjs eval <version> --out=dir [--baseline=report.json]` runs the pinned live eval (`scripts/live-eval.mjs --target=hosted`) through `POST /v1/chat`, with the `Cloudflare-Workers-Version-Overrides` header pinning the request to that version. Wallet tools run locally on the synthetic wallet, as in the extension. No credential is needed; the eval's requests count against the per-client daily cap of the machine that runs it. The report records the version id; a baseline from another version makes the run a new baseline candidate, not a regression by itself.
3. `ramp <version> 10 --stable <current-version>`, then `compare`, then `ramp <version> 50 --stable <current-version>`, then `compare`, then `ramp <version> 100`.
4. `rollback <current-version>` sends 100% of traffic back.

Between each `ramp`, wait for traffic, run this query over the window since the ramp (the same turn definition as `TURN` in `gateway/src/alerts.js`, every count weighted by `_sample_interval`, only the two versions) and save its JSON output:

```sql
SELECT blob2 AS version, SUM(_sample_interval) AS turns,
  SUM(_sample_interval * IF(blob6 != '', 1, 0)) AS errors,
  SUM(_sample_interval * double8) AS repaired,
  SUM(_sample_interval * double9) AS fallbacks,
  quantileWeighted(0.95, double7, _sample_interval) AS p95_ms
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND double11 = 0 AND (double12 = 1 OR blob6 != '')
  AND timestamp > NOW() - INTERVAL '2' HOUR
  AND blob2 IN ('<new-version>', '<stable-version>')
GROUP BY version FORMAT JSON
```

Tokens are summed over every agent request of the version, not only the turns (a request that ends a turn is one of them, but a tool round is a request too), so they are a second query, saved to a second file (#939):

```sql
SELECT blob2 AS version, SUM(_sample_interval * double5) AS prompt_tokens,
  SUM(_sample_interval * double6) AS completion_tokens
FROM cardybara_agent_metrics
WHERE blob1 = 'agent' AND timestamp > NOW() - INTERVAL '2' HOUR
  AND blob2 IN ('<new-version>', '<stable-version>')
GROUP BY version FORMAT JSON
```

Pass both files: `--metrics=turns.json --metrics=tokens.json` (rows are merged by version; a column given twice for one version is an error). One merged file works too, and so does the first query alone: `p95_ms`, `prompt_tokens` and `completion_tokens` are optional.

Then `node scripts/gateway-release.mjs compare <new-version> --stable <current-version> --metrics=result.json` (or the JSON on stdin). It holds no token and makes no network call. It prints turns, error, repair and fallback rates per version and one verdict:

- `hold`: either version has fewer than `minTurns` (20) turns. Wait for more traffic and run the query again.
- `rollback`: the new version's error rate, or its fallback rate, is at least `minRatePercent` (5%) and at least `rateMultiple` (2) times the stable version's. Run `rollback <current-version>`.
- `rollback` also when the new version's `p95_ms` is at least `latencyP95FloorMs` (15000) and at least `latencyP95Ratio` (1.5) times the stable version's: the rule and names of the hourly `latency` alert, so a slow version is caught during the 10% and 50% steps and not only after it has all the traffic.
- Tokens per turn (`prompt_tokens` and `completion_tokens` divided by `turns`, input and output) are printed for both versions. They never decide unless you pass `--max-token-ratio=R`: then a new version whose input or output tokens per turn are at least `R` times the stable version's is a `rollback` (whether a token increase should stop a ramp is the owner's call, so there is no default). A stable version with zero tokens has no ratio.
- `ramp`: otherwise. Go to the next `ramp` step.

The defaults are those of `DEFAULT_THRESHOLDS` in `gateway/src/alerts.js` (a test keeps them equal); override them with `--min-turns`, `--min-rate-percent`, `--rate-multiple`, `--latency-p95-floor-ms` and `--latency-p95-ratio`. A result file without the p95 or token columns (from before #939) still works: those figures print `n/a` and never decide. A malformed p95 or token value is an error, like a malformed count. A malformed version id, a version missing from the data or a malformed file is an error, never a `ramp`. The repair rate is shown but does not decide. Also roll back when the hosted eval has a case that passed on the stable version and fails now. `scripts/live-eval.mjs --target=hosted --dry-run` runs the hosted transport against an in-process gateway with a canned provider (no network, no code) and is covered by `tests/gateway-release.test.mjs`.

Before a tool schema change that older extension builds reject (`invalid_arguments`, e.g. #846, #851, #880), or before clearing a `disabledTools` switch set for one, read the turns per channel and build (the query under Metrics, or the weekly report's `Clients:` line): while builds older than the change still send a real share of turns, keep the switch on or hold the change. `unknown` is every build from before #881.

Owner steps: run the first real staged release. (The `CARDYBARA_EVAL_INVITE` secret is no longer read and can be deleted.)

## Web Push reminders (`/v1/push`)

The hosted web wallet's reminders (#373, #380) are Web Push. The ui side (service worker, permission prompt, IndexedDB wallet) is a separate issue; this is the gateway half.

- **Routes:** `PUT /v1/push` (no credential; counted against the client's `PUSH_WRITES_PER_CLIENT` and, for a new device, the global `MAX_PUSH_DEVICES`, both in `UsageLedger` before KV is written) takes exactly `{device, subscription:{endpoint, keys:{p256dh, auth}}, times:[{at, kind}]}` and replaces the device's whole record. `device` is a random 22 to 43 character base64url id the wallet makes; `at` is a whole-second UTC Unix timestamp, at most 200 entries, from one day ago to 400 days ahead; `kind` is `payment`, `fee` or `credit`. `DELETE /v1/push` (no credential; counted like a PUT) takes `{device}` and forgets it, giving its place back (a device that is not there is not an error). `GET /v1/push/key` returns `{publicKey}`, the VAPID public key the wallet subscribes with. Anything else in a body is `400 bad_request`; without the VAPID secrets all three answer `503 push_unavailable`. Add the web wallet's exact `https://` origin to `ALLOWED_ORIGINS` (#378).
- **Endpoints:** the Worker posts to the subscription's endpoint, so it must be `https`, without credentials or a port, on a browser vendor's push host (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`, `*.push.apple.com`; `PUSH_HOSTS` in `push.js`). A client cannot aim the Worker at another address.
- **Stored:** one KV key `push:<device>` in the `INVITES` namespace (no new resource) holding `{subscription, times}` and, as key metadata, the earliest fire time and the expiry. Nothing else: no card name, bank, tail, amount, date text, address or client id. A device not updated for 60 days is deleted by KV's own expiry (each PUT starts the 60 days again; the cron's rewrites keep the original expiry). A push service answering 404 or 410 deletes the device.
- **Sending:** the Cron Trigger `*/15 * * * *` lists the `push:` keys (one list call, the earliest fire time is in the metadata), reads only the devices that are due, sends one payload-free push each (`POST` with `Authorization: vapid t=<ES256 JWT>, k=<public key>`, `TTL: 86400`) and removes the times it sent. A push service answering 400, 403, 404 or 410 will never take the subscription: the device is deleted at once and its place freed. A failed push (5xx, 429, network) stays due for the next run and is dropped after 2 days. At most 200 devices a run, the rest 15 minutes later, to stay under the 1,000 subrequests of an invocation. Due devices are taken round robin by device id from where the last full run stopped (the KV key `pushcursor`), not oldest fire time first, so devices claiming an old fire time cannot starve the others. The hourly alert trigger (`7 * * * *`) is unchanged.
- **VAPID keys:** `scripts/gateway-set-vapid.sh` (owner, once) makes the P-256 pair and puts `VAPID_PRIVATE_KEY` (PKCS#8, base64url) and `VAPID_PUBLIC_KEY` (raw point, base64url) as Worker secrets; the private key goes straight into `wrangler secret put` and is never printed. It refuses to replace an existing pair unless `ROTATE=1`, because a new pair invalidates every subscription. `VAPID_SUBJECT` (a var in `wrangler.jsonc`) is the contact URL push services see.
- **Log line:** route `push`, status and `times` (the count of fire times); the endpoint, keys and device id are never logged. The cron logs counts only (`due`, `sent`, `gone`, `failed`, `expired`). Each of the three routes also writes a metrics data point with its name, status, duration and error code only (Metrics).
- **Free tier at 100 devices:** the cron is 96 invocations a day and 96 KV list calls (free limit 1,000 a day). KV reads are the due devices only (about 100 a day if each fires once; free limit 100,000). Writes are one per wallet update plus one per send (a few hundred a day at most; free limit 1,000), and the gateway already runs on Workers Paid, which includes millions of each. No new paid product.

## Accounts (`/v2/account`)

Email and password accounts and one server copy of the wallet document per user (#412, epic #410). Code: `gateway/src/accounts.js`; schema: `gateway/migrations/0001_accounts.sql`; tests: `tests/gateway-accounts.test.mjs`. Per-user access, document schema, export and the log-capture test are #413 ("Who can see what" below). The `/v1` routes are unchanged.

- **Routes** (JSON bodies, checked key by key; anything else is `400 bad_request`; the session is `Authorization: Bearer cbs_…`, never a cookie):

  | Route | Body | Answer |
  | --- | --- | --- |
  | `POST /v2/account/signup` | `{email, password}` | `202 {status:"code_sent"}` always; mails a 6-digit code. An email that already has a verified account gets a notice mail instead (no code), so the answer never tells whether an account exists |
  | `POST /v2/account/verify` | `{email, code}` | `200 {token, expiresAt}`: email verified, signed in |
  | `POST /v2/account/session` | `{email, password}` | sign in: `200 {token, expiresAt}`; unknown email and wrong password are both `401 invalid_credentials`; right password, unverified email `403 email_unverified` |
  | `DELETE /v2/account/session` | bearer | `200`: this session signed out |
  | `POST /v2/account/session/renew` | bearer, no body | `200 {expiresAt}`: this session's expiry, pushed to 30 days from now when less than 15 days were left, never past 365 days from sign-in; the token is not rotated. Expired or past the cap: row deleted, `401 unauthorized` (#766) |
  | `POST /v2/account/password/forgot` | `{email}` | `202` always; a reset code is mailed only if the account exists |
  | `POST /v2/account/password/reset` | `{email, code, password}` | `200 {token, expiresAt}`: new password, **every** older session revoked |
  | `POST /v2/account/password` | bearer, `{currentPassword, newPassword}` | `200`: every other session revoked, this one kept |
  | `GET /v2/account/wallet` | bearer | `200 {revision, formatVersion, document, updatedAt}`; revision 0 and `document: null` before the first write |
  | `PUT /v2/account/wallet` | bearer, `{baseRevision, formatVersion, document}` | `200 {revision, size}` if `baseRevision` is the stored revision (0 for none); otherwise `409 {error:{code:"stale_revision", revision}}`; over `WALLET_MAX_BYTES` (default 512 KiB) `413 too_large`; a document outside the schema `422 invalid_document` |
  | `GET /v2/account/export` | bearer | `200 {account, credentials, wallet, sessions, pendingEmailCodes}`: everything the server holds for this user (the password hash is named, not shown) |
  | `DELETE /v2/account` | bearer, `{password}` | `200`: every row of the user in every table deleted |

- **How big a wallet gets (`WALLET_MAX_BYTES`, #1063, #1145, #1163):** sync sends the wallet in a shorter form (`src/walletWire.js`, wallet formats 8, 9 and 12). Benefit marks are grouped by card, rule and rule revision, and handled-bill marks by card, each mark one row of fixed-shape parts (`"<id> <first day> <last day> [<status>] <marked at>"`, `"[yearless] <marked at> <bill date or label>"`; the status `used` and the kind `date` are left out), with an amount used in the same row and its title as a named JSON value. Format 9 also groups the cost ledger by card (`key`, `schema` and the card id follow from the record), writes a bank reading's read time and source once per card (naming only the fields that differ), and writes point readings and typed balances as fixed-shape rows grouped by card or programme. Format 12 writes a benefit cycle that is one whole calendar month as that month (`2026-01`) in place of its first and last day. Nothing is dropped and no history is compacted away; there is no compression or base64. A mark, or for the format 9 lists a whole section, that would not expand back to exactly what went in is sent as it was. Every reader expands the form first (`migrateWalletDocument`, and the upload check in `scripts/check-web.mjs`), so backups and older documents still import; a build from before format 9 meets a version 9 server copy as "newer", reads without writing and asks for a reload. The gateway is unchanged: it stores any version and the short form passes `validWalletDocument` as it is.

  Measured with the synthetic heavy-use wallet (`tests/wallet-size.test.mjs` prints these): **260,789 bytes as the `PUT` body, 50% of the 524,288 byte cap, and 7,723 of the 20,000 schema values** (`MAX_NODES`; with the offers section at its row cap, 4,228 bytes, and the change log at its cap, 14,449 bytes; 261,447 bytes and 6,880 values in format 11, which had no change log), down from 667,949 bytes (127%) and 19,181 values in format 7, and 357,502 bytes (68%) and 11,053 values in format 8. The test fails above 50% of the cap or 60% of the values.

  | Section (as sent) | Bytes | Of the cap |
  | --- | --- | --- |
  | `personalBenefits` (1,080 marks) | 103,895 | 20% |
  | `paymentMarks` (1,080) | 42,813 | 8% |
  | `costLedger` (90 fee and 30 account records) | 32,092 | 6% |
  | `rewardReadings` (200 rows, the cap) | 17,608 | 3% |
  | `manualBalances` (200 rows, the cap) | 14,351 | 3% |
  | `changeLog` (100 changes, the cap) | 14,449 | 3% |
  | `bankReadings` (30 cards) | 11,508 | 2% |
  | `walletCards`, `cardEdits`, `cardProducts`, `plaidLinks`, `pointValues`, `favorites`, `cardMerges`, `reminderSettings` | 19,524 together | 4% |

  Assumptions of the generator (`tests/heavy-wallet.mjs`): 30 bank-page cards spread over Chase, Amex US, BOA, Citi US, Amex HK, HSBC HK and SC HK, and 10 removed cards; for 36 months, one benefit mark and one handled bill per card per month (every fourth benefit mark also records an amount used; rule ids are 50 characters, the average of the knowledge data); a fee record per card for each of 3 years and one credit limit record; every bank reading field except the yearless due date and the no-payment statement; point readings and manual balances at their row caps; a Plaid link for each of the 18 US cards; a nickname, fee date, typed-in bill, card type and favourite for every card; every point value set; 5 declined card merges. Card offers (format 11) are held to 24 rows in all and 12 per card (`MAX_OFFER_ROWS`, `MAX_OFFERS_PER_CARD` in `src/offerReadings.js`), about 175 bytes a row; the heavy wallet carries them at that cap, and a test fills them with the longest allowed text to check the byte cap and schema. The change log (format 12, #1393) keeps the newest change sets up to 100 changes in all (`MAX_LOGGED` in `src/changeLog.js`) and is at that cap here. It has no imported snapshot rows (an imported backup's transactions and offers would add to these figures). At this rate the marks add about 54,000 bytes a year, so the short form reaches the byte cap after roughly another five years; a card with several monthly credits marked separately gets there sooner.

- **Passwords:** at least 10 characters, PBKDF2-SHA256 through WebCrypto with a random 16-byte salt per user and 100,000 iterations (the most Workers' WebCrypto allows; the count is stored per user so a later raise can rehash on sign-in). An unknown email still spends one hash so its answer takes as long as a wrong password.
- **Email codes:** 6 digits, uniform; stored only as an HMAC keyed by the secret `ACCOUNT_SECRET`; 10 minutes; one use; deleted after 5 wrong tries (`code_invalid`, `code_expired`).
- **Sessions:** 32 random bytes; only their SHA-256 is stored; 30 days from sign-in or from the last renewal (`POST /v2/account/session/renew`, which the wallet calls at start when less than 15 days are left), with an absolute cap of 365 days from sign-in, after which the user signs in again (#766). Older builds that never renew keep the fixed 30 days.
- **Limits:** every route goes through `RATE_LIMITER` per client like the `/v1` routes, before D1 or Email Sending is touched (tested for each `/v2/account` route in `tests/gateway-accounts.test.mjs`). Per email (keyed by an HMAC of the email in `auth_limits`, the same for emails with no account): 5 failed sign-ins within 15 minutes lock sign-in for 15 minutes, even with the right password (`429 account_locked` with `Retry-After`); at most 5 code mails an hour (`429 too_many_codes`).
- **Expired rows (#778):** the hourly Cron Trigger (`7 * * * *`, next to the alert check) runs `purgeExpired` (`gateway/src/purge.js`): it deletes `sessions`, `email_codes` and `passkey_challenges` whose `expires_at` has passed, and `auth_limits` rows whose lock is over and whose window started at least an hour ago (so no lock or count still in force is touched). At most 500 rows per table per run (a `rowid` subquery with `LIMIT`, since D1 has no `DELETE ... LIMIT`), well inside the included D1 usage. It never touches `users`, `wallets`, `passkeys`, push or Plaid data; unverified or inactive accounts are not deleted by age. It logs one line of counts per table (`{"purge":{"sessions":n,...}}`), never an email, user id or token, and writes one `purge` metrics point per run (rows per table, failed tables, tables at the cap; Metrics, #844) that the `purge` alert signal and the weekly report read.
- **Tables:** `users` (id, email, verified, password hash, salt, iterations), `email_codes`, `sessions`, `wallets` (`user_id`, `revision`, `document` JSON, `format_version`, `size`, `updated_at`), `auth_limits`. Deleting an account empties all five for the user (tested).
- **Log line:** route (`account_*`), status, error code, `user` (first 16 hex of an HMAC of the session's user id) and `size` (blob bytes). No email, password, code, token or wallet content (tested with a capture of every line).
- **Until configured** the account routes answer `503 account_unavailable`: they need the D1 binding `DB`, the `send_email` binding `EMAIL`, the var `ACCOUNT_EMAIL_FROM` and the secret `ACCOUNT_SECRET` (at least 16 characters). Production (2026-11-17) has all four: D1 `cardybara-accounts` (migrations 0001–0003 applied), `ACCOUNT_SECRET`, and Email Sending on the zone `cardybara.dev` with sender `no-reply@cardybara.dev` (SPF, DKIM and DMARC records were added by Cloudflare when sending was enabled).

### Passkeys (`/v2/account/passkey`, #461)

WebAuthn sign-in for an existing account, as a second way in beside email and password (the password stays; nothing here replaces it). Code: `gateway/src/passkeys.js`; schema: `gateway/migrations/0002_passkeys.sql` (apply it after 0001 with the same `wrangler d1 migrations apply`); tests: `tests/gateway-passkeys.test.mjs` (a software authenticator, `tests/helpers/virtual-authenticator.mjs`) and `tests/account-passkey-phone.test.mjs` (real headless Chrome at 375 px with Chrome's virtual authenticator).

| Route | Body | Answer |
| --- | --- | --- |
| `GET /v2/account/passkey/status` | none | `200 {enabled}`; true only when `PASSKEY_ORIGIN` is set. The PWA hides its passkey controls until it is true |
| `POST /v2/account/passkey/register/options` | bearer, `{}` | `200 {challengeId, publicKey}`: creation options for this user (discoverable credential, `attestation: none`, ES256 or RS256, existing passkeys excluded) |
| `POST /v2/account/passkey/register/verify` | bearer, `{challengeId, credential, name}` | `200 {id}` |
| `GET /v2/account/passkey` | bearer | `200 {passkeys:[{id, name}]}` |
| `DELETE /v2/account/passkey/:id` | bearer | `200`; an id that is not the caller's is `404 not_found` |
| `POST /v2/account/passkey/login/options` | `{}` | `200 {challengeId, publicKey}`: no email asked, the authenticator picks the credential |
| `POST /v2/account/passkey/login/verify` | `{challengeId, credential}` | `200 {token, expiresAt, email}`: a normal 30-day session |

- **Relying party:** the var `PASSKEY_ORIGIN` is the PWA's exact origin (`https://…`, no path; `http://localhost` only with `LOCAL_DEV=1`); the rpId is its hostname, and `clientDataJSON.origin` must equal it. The gateway's own CORS list (`ALLOWED_ORIGINS`) must name the same origin. Unset, the passkey routes answer `503 passkey_unavailable`.
- **Challenges:** 32 random bytes in `passkey_challenges`, bound to a purpose and a user, good for 5 minutes, and deleted the moment they are read, before anything is verified: a replay, a retry after a wrong answer and an expired one all get `400 challenge_expired`.
- **Checks:** type, challenge, origin, `crossOrigin`, rpIdHash, user-presence flag, the signature over `authData || SHA-256(clientDataJSON)` (ES256 or RS256, public key stored as JWK), the userHandle when sent, and a signature counter that must rise unless both sides are 0. Anything wrong is `401 passkey_invalid`. Attestation is not asked for and not checked.
- **Limits:** at most 10 passkeys per account; the per-client rate limiter covers every route. A passkey signs in only a verified account.
- **Tables:** `passkeys` (credential id, user, name, public key, algorithm, signature counter, created) and `passkey_challenges`. Deleting the account empties both for the user (tested); the export lists each passkey's name and date, never its key.
- **Extension:** it signs in through the PWA with `chrome.identity.launchWebAuthFlow` (split from #461 into its own issue); a passkey made on the web origin cannot be used from `chrome-extension://`.

### Chat history (`/v2/account/chats`, #1227)

The opt-in, end-to-end encrypted copy of the assistant's chats, apart from the wallet document. Code: `gateway/src/chats.js`, client `src/chatCrypto.js` (keys, sealing) and `src/chatSync.js` (pull, merge, push); schema: `gateway/migrations/0006_chats.sql`, **applied before the gateway that has these routes is deployed** (same `wrangler d1 migrations apply`; without it they answer `503` and the rest works); tests: `tests/gateway-chats.test.mjs`, `tests/chat-sync.test.mjs` (both on Node's SQLite, `tests/helpers/sqlite-d1.mjs`) and `tests/chat-sync-phone.test.mjs`.

| Route (all bearer) | Body | Answer |
| --- | --- | --- |
| `GET /v2/account/chats/key` | none | `200 {keyId, wraps:[{id, salt, iv, data}]}`; `keyId: null` when there is no copy. `id` is `code` or a passkey's credential id |
| `PUT /v2/account/chats/key` | `{keyId, wrap}` | `200`; an account that has a key: `409 chat_key_exists` |
| `POST /v2/account/chats/key/passkey` | `{keyId, wrap}` | `200`; the wrap's id must be a passkey of the account |
| `GET /v2/account/chats?key=&since=` | none | `200 {items, cursor, more}`: changes numbered above `since`, 40 a page; a deleted conversation is `{seq, conversationId, deleted:true}` |
| `PUT /v2/account/chats` | `{keyId, items:[{conversationId, turnId, iv, data, at}]}`, up to 40 | `200 {stored:[{turnId, seq}], deleted:[conversationId]}`; a turn already stored keeps its row |
| `POST /v2/account/chats/delete` | `{keyId, conversationIds}` or `{keyId, all:true}` | `200 {deleted}`: ciphertext gone, one tombstone each |
| `DELETE /v2/account/chats` | none | `200`: the whole copy gone, wrapped keys included |

- **Key id:** every request names the key it was made for; another or no key is `409 chat_key_changed`, and that device stops syncing and keeps its chats.
- **Caps:** 50 conversations (the oldest becomes a tombstone), 8 MB an account (`413 chat_full`), 128 KB a turn, 90 days. `purgeChats` runs with the hourly purge: conversations with nothing newer than 90 days, and tombstones as old, at most 500 rows a run; it logs a count (`purge_chats`).
- **Deletion:** account deletion empties `chat_keys`, `chat_wraps` and `chat_items`; removing a passkey removes its wrap. The export gives counts only.
- **Metrics:** account points named `chat_pull`, `chat_push`, `chat_delete` and `chat_key`.

### Who can see what (#413)

- **Per-user access:** every `/v2/account` handler takes the user from the bearer session (`session()` in `accounts.js`); no route reads a user id from the body, path or query, and a body key it does not know is `400 bad_request`. User A's session cannot read, overwrite or delete user B's blob (tested).
- **What is stored:** the wallet document only, checked against `gateway/src/walletSchema.js`: the nine sections of #411 (`cards`, `cardEdits`, `productChoices`, `paymentStates`, `pointValues`, `reminders`, `favorites`, `benefitEvents`, `costEvents`), JSON values only, strings up to 4,000 characters, depth 8, and no key such as `evidence`, `rawText`, `html` or `screenshot` at any depth. Anything else is `422 invalid_document` and nothing is stored. The per-section item shapes are tightened when #411 fixes them.
- **Who can read D1:** the server copy is readable, not encrypted against the operator. The only people who can read the `wallets` table are those who can open the owner's Cloudflare account (dashboard, `wrangler d1 execute`, API token). Claude does not read user rows; it reads them only when the owner asks for a named issue, and then takes the least needed and keeps it out of Git and issues. Counts and sizes for operations come from the log line and Analytics Engine, not from rows.
- **Logs and observability:** route, status, error code, user id hash and blob size only; Workers observability sees the same line, never a request body.
- **Export and delete:** `GET /v2/account/export` and `DELETE /v2/account` (above) cover all five tables; delete is tested to leave 0 rows in each.

### Run accounts locally

`node --test tests/gateway-accounts.test.mjs` runs every case on the gateway's own code with an in-memory D1 (`memoryD1` in `gateway/src/local.mjs`, which applies the real migration file) and a mail stand-in that keeps the messages (`memoryMail`). Under wrangler (Node 22): `npx wrangler@4.155.0 d1 migrations apply cardybara-accounts --local --env local --config gateway/wrangler.jsonc`, then `wrangler dev --env local` as in "Run it locally"; the local env has a local D1 and an `EMAIL` binding. Local `wrangler dev` sends nothing: it writes each `send_email` message's text to a file under `gateway/.wrangler/tmp/email/` (gitignored) and logs its path. `node scripts/gateway-accounts-smoke.mjs http://127.0.0.1:8798 --mail-dir gateway/.wrangler/tmp/email` then runs, with throwaway synthetic emails: sign up, verify with the mailed code, a wrong code after it (400), sign in, a wrong password (401), empty wallet, PUT (revision 1), a stale PUT (409), a document over `WALLET_MAX_BYTES` (413), forgot and reset with the mailed code, the pre-reset session refused (401), delete, sign-in after delete (401), and a sixth failed sign-in within 15 minutes (`429 account_locked`). **Verified 2026-11-22 under `wrangler dev --env local` (wrangler 4.150.0, workerd, Node 22)**: all 15 steps passed, afterwards `users`, `sessions`, `wallets` and `email_codes` held 0 rows, and none of the gateway's log lines carried an email, password, code or token.

### To deploy accounts (done in production 2026-11-17)

1. Create the D1 database (included usage only, no paid plan): `npx wrangler@4.155.0 d1 create cardybara-accounts`. Add to the top level of `gateway/wrangler.jsonc`: `"d1_databases": [{"binding": "DB", "database_name": "cardybara-accounts", "database_id": "<id from create>", "migrations_dir": "migrations"}]` (the id is not a secret). Apply the schema: `npx wrangler@4.155.0 d1 migrations apply cardybara-accounts --remote --config gateway/wrangler.jsonc`.
2. Email Sending: onboard the sender domain (DNS records Cloudflare gives for SPF/DKIM) and pick the sender, then add `"send_email": [{"name": "EMAIL"}]` and the var `ACCOUNT_EMAIL_FROM` (for example `Cardybara <no-reply@…>` on that domain). Which domain to send from is the owner's choice (#410 approved the service, not a domain).
3. Secret `ACCOUNT_SECRET`: `openssl rand -base64 32 | npx wrangler@4.155.0 secret put ACCOUNT_SECRET --config gateway/wrangler.jsonc`, never printed or committed. Rotating it voids open email codes and restarts the per-email counters; passwords and sessions are not affected.
4. Add the web wallet's exact `https://` origin to `ALLOWED_ORIGINS` if not there yet (#378), deploy, and check the routes with a test mailbox: `node scripts/gateway-accounts-smoke.mjs https://<gateway> --email <test mailbox> --origin https://cardybara.dev` asks for each mailed code on the terminal and deletes the account at the end. **Run against production on 2026-12-01** (`https://cardybara-gateway.cardybara.workers.dev`, origin `https://cardybara.dev`, a plus-addressed owner test mailbox, #560): every step passed, as reported by the owner; the per-step output was not kept.

### Price and limits (checked 2026-11-16 on Cloudflare's public pages)

- **Email Sending** ([pricing](https://developers.cloudflare.com/email-service/platform/pricing/), page updated 2026-06-09): outbound mail to arbitrary recipients needs Workers Paid (not available on Free); 3,000 emails a month included per account, then US$0.35 per 1,000. Mail to verified destination addresses is free and not counted. [Limits](https://developers.cloudflare.com/email-service/platform/limits/) (page updated 2026-10-30): 25 MiB per message, 50 recipients; the daily sending quota is not published (new accounts start low and it grows with sending history) — unknown for this account. The gateway already runs on Workers Paid, so no new plan; at most 5 code mails per email per hour keeps one address from using the quota up, but the account-wide monthly total is bounded only by the per-client `RATE_LIMITER`. Since #860 every send attempt is counted (`mails_sent` in the account metrics point), the `mail` alert opens at 80% of the 3,000 included, and the weekly report has the month-to-date count.
- **D1** ([pricing](https://developers.cloudflare.com/d1/platform/pricing/), page updated 2026-10-30): Workers Paid includes 25 billion rows read and 50 million rows written a month and 5 GB storage (overage US$0.001 per million rows read, US$1.00 per million rows written, US$0.75 per GB-month). A friends beta (a few hundred users, a wallet of up to 512 KiB each, a few writes per sign-in or sync) stays far inside that.

## Agent access (`/v2/oauth`, #1397, epic #1392)

An outside agent the user chose (Claude, ChatGPT, ...) gets its own scoped, revocable credential, separate from the account session. **Off by default:** every route below answers `404 not_found` unless the var `AGENT_OAUTH` is `"1"` (`"0"` in `wrangler.jsonc`; `"1"` only in the `local` env). Turning it on in production is the owner's decision (#1401). The user's own list and revoke routes work with the switch off, so a grant can always be ended. Code: `gateway/src/oauth.js`; schema: `gateway/migrations/0005_agent_oauth.sql`; tests: `tests/gateway-agent-oauth.test.mjs`. The MCP route is served by `gateway/src/mcp.js` ("MCP endpoint" below); it calls `authenticateAgent(env, token, now, scope)` from `oauth.js`.

- **Specification and library.** The MCP authorization specification of revision 2025-06-18 (OAuth 2.1 draft; RFC 8414 server metadata, RFC 9728 protected resource metadata, RFC 7591 dynamic client registration, RFC 7636 PKCE, RFC 8707 `resource`). That was the newest revision known when this was written; it was not re-checked online, so compare it with the current one before the launch review (#1401). No library: the flow is small, the Worker already hand-rolls account code on WebCrypto, and a dependency would be new supply chain.
- **Routes** (all public, no extension Origin, rate limited per client like the other public routes):

  | Route | Answer |
  | --- | --- |
  | `GET /.well-known/oauth-authorization-server` | server metadata: S256 only, public clients (`none`), scopes `wallet.read` and `wallet.propose` |
  | `GET /.well-known/oauth-protected-resource` and `.../v2/mcp` | resource metadata for the MCP route `/v2/mcp` |
  | `POST /v2/oauth/register` | JSON `{client_name, redirect_uris}`: `201 {client_id, ...}`. 1 to 5 redirect URIs, `https` or `http` on a loopback host, no fragment or credentials. At most 2000 client rows; an idle client is purged after 90 days |
  | `GET /v2/oauth/authorize` | the consent screen (HTML, nonce CSP, no framing). It shows the agent's name with the words that Cardybara has not verified it, the redirect host, and each requested scope in plain words as a checkbox. An unknown client or a redirect that is not an exact match shows an error page and redirects nowhere; any other fault goes back to the registered redirect as an OAuth error. Text in zh-CN, zh-TW and en-US by `Accept-Language` |
  | `POST /v2/oauth/authorize` | same origin only; the consent screen's own call: the full request again, `approve`, the `granted` scopes (a non-empty subset of those requested), and the account email and password (checked with the sign-in lockout; no account session is created or sent). Answers `{redirect}` with a one-time code, 5 minutes |
  | `POST /v2/oauth/token` | form body. `authorization_code` with the PKCE verifier and the same redirect URI; `refresh_token`. Errors are `{error}` as in RFC 6749 |
  | `POST /v2/oauth/revoke` | RFC 7009: ends the grant of any token given; always 200 |
  | `GET /v2/agent/grant` | an agent token: `{scopes, client}`; shows what a token may do, never wallet data |
  | `GET /v2/account/agents`, `POST /v2/account/agents/revoke {id}` | account session: the user's connected agents (name, redirect host, scopes, time) and revoking one; another user's id is `404` |

- **Scopes.** `wallet.read` (cards, credits, calculations) and `wallet.propose` (send changes for review). Each can be granted alone; the user unticks one on the consent screen. There is no scope for amounts or last digits.
- **Tokens.** Access tokens `cba_...` live 1 hour. Refresh tokens `cbr_...` live 30 days and rotate on every use; presenting an already-rotated one revokes the grant and every token of it. A code used twice revokes the grant it made. Codes, access tokens and refresh tokens are stored only as SHA-256 hashes. Account sessions are `cbs_...`; `accounts.bearer()` accepts only that prefix, so an agent token is refused (`401`) on every `/v2/account` and `/v2/plaid` route, and `authenticateAgent` accepts only `cba_`, so an account session is refused on agent routes.
- **PKCE and redirects.** `S256` is required; `plain` and a missing challenge are refused. Redirect URIs are compared exactly (scheme, host, port, path, query). The `resource` parameter, when sent, must be this gateway's MCP URL.
- **Tables** (all in 0005): `oauth_clients` (client id, unverified name, redirect URIs, times; no user data), `oauth_grants` (user, client, scopes, hashed refresh token and the previous one), `oauth_codes`, `oauth_access`. Not in `TABLES` of `accounts.js` (they may be absent until the migration is applied); `oauth.deleteUserAgents` empties them for the user, and removes a client no other grant uses, on **account deletion, password reset and password change**. `GET /v2/account/export` lists the user's agents (name, scopes, time; no token or hash). The hourly cron purges expired codes, tokens and grants and idle clients (`purgeOAuth`, counts only).
- **Who can see what.** The user sees their own agents in the export and the list. The agent sees only what its scopes allow once the MCP route exists; the consent screen's page shows the agent's self-declared name to the signed-in user, never another user's data. The operator sees, in the log line, the route, status, error code and a hash of the user id; never a token, code, email, password, client name or redirect URI. No analytics point is added.
- **Not covered.** Browser-based agents calling the token route from a web page (no CORS preflight is answered: the agent's server calls it). The PWA screen for connected agents is another issue of #1392.

### Tools for an outside agent (#1396)

The tools are defined once, in `src/toolRegistry.js`; the model's `agentTools` is generated from it. For an outside agent
`src/toolContext.js` builds the tool context from an account's wallet document, and `src/toolContract.js` runs a tool on it and
returns `{tool, data, evidence}`. `data` holds only the fields on the allow-list of `src/toolOutputs.js`: a new field in a tool result
is not sent until it is listed there, and `tests/tool-contract.test.mjs` fails until it is listed or named as withheld. `evidence` has
the source links with their check dates and the fields whose value is unknown.

The MCP endpoint (#1398, below) serves it. Those modules load the card catalogue and the knowledge, so a route must import them
dynamically, as `gateway.js` does `agent.js`; importing them when the script starts would break the startup limit.
The caller passes the user's calendar day, because the Worker's own day (UTC) can be a different one.

### MCP endpoint (`POST /v2/mcp`, #1398)

An outside agent reads the user's synced wallet through the tools of #1396. **Behind `AGENT_OAUTH`** like the rest of agent access: `404 not_found` until it is `"1"`; turning it on in production is the owner's decision (#1401). Code: `gateway/src/mcp.js`, wired in `gateway.js`; tests: `tests/gateway-mcp.test.mjs`. **Read only:** nothing on this route writes a wallet, and a tool that proposes (#1395) is not served until that issue adds it (`wallet.propose` lists no tool yet). No model call happens on our side, so the route costs no model spend.

- **Transport.** MCP Streamable HTTP, revisions `2025-06-18` and `2025-03-26`, stateless, JSON answers only: one JSON-RPC message per POST (`initialize`, `ping`, `tools/list`, `tools/call`; a notification or a client reply gets `202`). No batches, no event stream (`GET` is `405`), no sessions. No SDK is used (same reason as oauth.js).
- **Who.** `Authorization: Bearer cba_...` only. No token, an unknown, expired or revoked one, or an account session is `401` with a `WWW-Authenticate` that names the resource metadata; a tool the grant does not cover is `403 insufficient_scope`. A request with an `Origin` header (a web page) is refused; an agent's server sends none. The wallet read is the grant's own user: no argument names a user or a wallet.
- **Wallet.** The document last synced to `/v2/account/wallet`, turned into a tool context by `src/toolContext.js` and run by `src/toolContract.js`. A user with no synced wallet gets a tool error that says how to turn sync on. Every result has `syncedAt` (when the wallet was last synced) and `day` (the UTC day date-dependent results were worked out for; the Worker does not know the user's own day). A document from a newer build is not read (`wallet_format_newer`). Only what the allow-list of `src/toolOutputs.js` names leaves; balances, statement amounts, last digits, transactions, Plaid data and hidden cards never do.
- **Tool descriptions** are written for a model with none of our prompt: each starts with when to use the tool, then the registry text, then how to read a result (read-only, quote numbers as returned, what `unknown` means). The model's own tool definitions are unchanged.
- **Limits.** Per grant 30 and per user 60 calls a minute (`MCP_GRANT_PER_MINUTE`, `MCP_USER_PER_MINUTE`), counted in the isolate and again on the platform limiter `RATE_LIMITER` under hashed keys (`429 rate_limited` with `Retry-After`). The request body is at most 16 KiB and one result at most 128 KiB (`MCP_RESULT_BYTES`): a larger answer is a tool error asking for a narrower question, never a cut one. The largest answer the offline eval wallets give is about 96 KB.
- **Metrics and log.** One Analytics Engine point per request, `blob1` = `mcp`: `blob2` method (a fixed MCP method or `other`), `blob3` tool name (a registry name or empty), `blob4` the registered client id, `blob5` one outcome word (`ok`, `no_synced_wallet`, `wallet_format_newer`, `result_too_large`, `invalid_arguments`, `unknown_tool`, `tool_failed`, `protocol_error`, or the gateway's refusal code such as `unauthorized`, `rate_limited`); doubles `status`, `duration_ms`. Never an argument, a result or a token. The log line is the usual one (route, status, error code, hash of the user id).
- **Startup.** `mcp.js` loads the tool modules on the first `tools/list` or `tools/call`; `initialize`, `ping` and every refusal stay light.

## Plaid-linked credit cards (`/v2/plaid`)

### Plaid connection slots

The personal free trial allows a fixed number of Items (`PLAID_ITEM_LIMIT`, 20) and counts every Item it ever created: `/item/remove` frees no slot, and a duplicate link is another Item. The gateway keeps its own count: `completeLink` adds one row to `plaid_items_created` (migration `0004_plaid_created.sql`: a random id and the time only, not personal data, not in `TABLES`, kept when an account is deleted) for each new Item, never for a re-exchange of the same token. Items used = rows of `plaid_items_created` + KV `settings.alerts.plaidItemsBefore` (the Items created before the table existed; read the Items count from the Plaid Dashboard once after deploying 0004 and set the difference), never fewer than the rows of `plaid_items`. In production (not sandbox, which has no cap) `POST /v2/plaid/link` for a new Item answers `429 plaid_limit` without calling Plaid once Items used reach `settings.alerts.plaidItemLimit` (default 20), so a user is not sent through the bank sign-in only to be refused at the exchange; update mode (repairing a login) is never refused, and an unreadable count leaves the decision to Plaid. **After upgrading the Plaid plan, raise `plaidItemLimit` in KV `settings.alerts`** (edit the KV entry `settings` with `wrangler kv key get` and `put`, keeping its other keys), or new links stay refused. The `plaid_slots` alert and the weekly report use the same count.

US credit cards connected through Plaid (plan, decisions and owner tasks: `PLAID_PLAN.md`). Code: `gateway/src/plaid.js` (routes, sync, webhooks) and `gateway/src/plaidPage.js` (the hosted Link page); schema: `gateway/migrations/0003_plaid.sql` (apply after 0002 with the same `wrangler d1 migrations apply`); tests: `tests/gateway-plaid.test.mjs` (a fake Plaid API, real ES256-signed webhooks), `tests/plaid-wallet.test.mjs` and `tests/plaid-panel.test.mjs` (wallet side). In the extension and the PWA (owner 2026-11-17), for any signed-in account: the extension opens the Link page in a tab; the PWA goes there in its own window, and the page sends it back to `<PWA origin>/#settings` when Link is done. The origin to go back to rides in the fragment (`&r=`, set by the server from the request's admitted `Origin`), and the page follows it only when it is exactly one of the listed web origins in `ALLOWED_ORIGINS`, which the server embeds in the page: no open redirect.

| Route | Caller | Body | Answer |
| --- | --- | --- | --- |
| `POST /v2/plaid/link` | wallet (extension or PWA), bearer | `{}` or `{itemId}` (repair a broken login) | `200 {url, expiresAt, mode}`: `url` is this Worker's Link page with a one-time handle in the fragment (`#s=pls_…`, 1 hour) |
| `GET /v2/plaid/link` | browser tab or the PWA's window (public) | none | the Link page (HTML, in the wallet's language when the fragment has `&l=zh-CN\|zh-TW\|en-US`, else the browser's; strict CSP: scripts only by nonce and from `cdn.plaid.com`); also the OAuth redirect URI. An OAuth return (`?oauth_state_id=`) that finds no handle in this browser's storage (on iOS a bank can send the user back into Safari instead of the Home Screen app) says the bank returned to another browser window, nothing was connected, and to open Cardybara from the Home Screen (or the starting tab) and press Add again (#862); a real `link_expired` still says the link expired. From the iPhone Home Screen app (iOS 17+) the wallet opens this page in Safari from the start, with `&app=1` and without `&r=` (#1466, `src/plaidSafari.js`), so the bank's return finds the handle; the page then says to go back to the Home Screen icon and never redirects |
| `POST /v2/plaid/link/token` | the Link page, same origin | `{handle}` | `200 {linkToken, mode}`, the same token every time (OAuth return) |
| `POST /v2/plaid/link/complete` | the Link page, same origin | `{handle, publicToken, metadata}` | `200 {status: linked\|repaired\|duplicate, itemId, sync}`; the handle is spent |
| `POST /v2/plaid/link/exit` | the Link page, same origin | `{handle, error, linkSessionId, status}` | `200`; recorded on the log line only |
| `GET /v2/plaid/cards` | wallet, bearer | none | `200 {items, cards}`: each credit card's balance, limit, statement balance and date, minimum, due date, APRs, last payment |
| `GET /v2/plaid/transactions` | wallet, bearer | none | `200 {transactions, truncated}`: newest 2,000 |
| `POST /v2/plaid/refresh` | wallet, bearer | `{}` or `{itemId}` | the user's "Sync": `/transactions/sync` then `/liabilities/get` per Item (once a minute per Item at most), then the cards |
| `DELETE /v2/plaid/item` | wallet, bearer | `{itemId}` | `/item/remove` at Plaid, then every row of the Item |
| `POST /v2/plaid/webhook` | Plaid (public) | Plaid's JSON | `200` once the `Plaid-Verification` JWT checks out (ES256 only, key by `kid` from `/webhook_verification_key/get`, at most 5 minutes old, SHA-256 of the raw body); `401 webhook_invalid` otherwise. `SYNC_UPDATES_AVAILABLE` runs `/transactions/sync`, `LIABILITIES DEFAULT_UPDATE` runs `/liabilities/get`, `ITEM` webhooks set the Item's status; the work runs after the answer (`waitUntil`) |

- **Link:** `products: ["transactions"]`, `additional_consented_products: ["liabilities"]`, US only, credit-card accounts only (`account_filters`), 365 days of history, `webhook` set to this Worker's `/v2/plaid/webhook` when it is https (`PLAID_WEBHOOK_URL` overrides), `redirect_uri` only when `PLAID_REDIRECT_URI` is set. Before an exchange, a Link at an institution where the user already has an Item with an overlapping account (mask and subtype) is answered `duplicate` and not exchanged.
- **Secrets and environment:** `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` (`sandbox` or `production`; the one source of the API host) and `PLAID_TOKEN_KEY` (32+ characters; keys the AES-GCM encryption of access tokens; `LOCAL_DEV=1` falls back to a fixed key). Without them, or without working accounts, every `/v2/plaid` route answers `503 plaid_unavailable`.
- **Tables:** `plaid_items` (Item id, user, encrypted access token, institution, the duplicate-check keys, sync cursor, status, last accounts and liabilities snapshot), `plaid_transactions` (allow-listed fields only), `plaid_link_sessions` (handle hash, user, link_token, expiry). Account deletion calls `/item/remove` for each Item, then empties all three (tested); the export lists them, naming the token without showing it.
- **Plan cap:** when the Plaid plan's connection slots are used up (`TRIAL_CONNECTION_LIMIT`, `CREDITS_EXHAUSTED`, `ADDITION_LIMIT`; the personal free trial has 20), `POST /v2/plaid/link` and the exchange answer `429 plaid_limit` without retrying, the Link page says so, and the wallet keeps the linked cards and Sync but disables Add. Without the Plaid secrets every route answers `503 plaid_unavailable` and the wallet panel only says the service is not set up.
- **Log line:** route (`plaid_*`), status, error code, user hash, Plaid `request_id`s with their error codes (and Plaid's `error_message`, cut to 200 characters, for `INVALID_REQUEST`/`INVALID_INPUT` errors, which say which field was wrong; token-shaped strings, long opaque runs and the request's `client_user_id` are replaced with `[redacted]` first), the Link `link_session_id`, and the webhook type and code. Never a token, secret, amount or merchant (tested).
- **Locally:** `wrangler dev --env local` reads `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_ENV` from `gateway/.env` (built by `cd gateway && plaid keys write --env sandbox --gitignore` from `gateway/.env.example`; wrangler ignores `.env` while `gateway/.dev.vars` exists). No webhooks reach a local run; the wallet's Sync button pulls. A PWA built against the local gateway and served by `npm run preview` (`http://127.0.0.1:8776`) is admitted because the local env lists that exact origin and `LOCAL_DEV=1` allows an exact `http://127.0.0.1`/`localhost` origin; production admits only `https://`.

## Expected monthly cost

- **Cloudflare:** Workers Paid, US$5 a month, because the assistant's knowledge tools need more CPU than the Free plan's 10 ms per request (Deploy, step 2). Requests, KV reads and Durable Object use of a friends beta stay within what that plan includes. Accounts (once deployed) add D1 and Email Sending, both within what Workers Paid includes for a beta (3,000 emails a month; Accounts, "Price and limits").
- **Model:** bounded by the monthly budget (default US$10; `set-caps --monthly-usd` changes it), the gateway's ceiling, with the provider-side spend limit on a dedicated key as the backstop. One client's daily cap (default 300,000 tokens, at most about US$0.70 a day at the example prices) limits how fast one network address can drain it; someone with many addresses is held by the daily budget (default monthly / 30, about US$0.33 a day), so the month cannot be burned in a day; the budgets, not the per-client cap, are the ceiling (`assistantOff` or `set-caps --monthly-usd 0` stop it at once). A chat question is usually 2–4 completions, each one a request against the daily cap (200 requests are about 60 questions); with the tool list each completion sends several thousand input tokens. As a rough guide, at US$0.6 input / US$2.4 output per million tokens, a question of about 20,000 input and 1,000 output tokens costs about US$0.015, so US$10 covers roughly 650 questions a month. Check the provider's current prices and set `PRICE_*` to match.

## Privacy

The assistant runs in the Worker: it receives the question, the trimmed history, the wallet summary (held products, regions, programmes, point-value overrides, fee date set or not; never an amount, tail, statement, payment data or hidden card) and, for a wallet tool it asked for, that tool's result only. A points balance the user typed in (US Membership Rewards or Ultimate Rewards, never a bank reading) is the one balance that can arrive, and only inside the result of `points_accounts` or `convert_points`: a client holding one posts to `/v1/chat?points=entered`, which runs those two tools on the client (#1034). The summary never carries it. These pass to the model provider and are not stored by the gateway; the gateway logs only the time, route, token counts, counts of rounds and results, and status; to count use per person it keeps a salted hash of the network address (never the address) for that UTC day only, deleted after midnight UTC, or, for a signed-in user, a salted hash of the account for that calendar month only; the metrics data points (Metrics) add only counts, durations, codes and release identity. Card-type recognition (bank, region and card name) passes through the proxy route the same way. Wallet tools never return bank-read balances or card numbers. There is no model-assisted bank parsing (retired with #1130): bank parsing is rule-based and fails closed, so bank figures never go through the gateway. There is no invite code and no credential is needed; a signed-in wallet sends its account session, used only to count its use.

Plaid-linked cards (`/v2/plaid`, extension and PWA, opt-in): unlike bank-page reading, these figures do reach the gateway and are stored in D1 for the user (see the section above and `PRIVACY.md`).

Accounts (`/v2/account`, once deployed): the server holds the email, a slow password hash, hashed codes and sessions, and, for a user who turns sync on, a readable copy of the wallet document (owner decision 2026-11-16, #410); D1 encrypts it at rest. Deleting the account deletes all of it. The log line keeps route, status and error code only.
