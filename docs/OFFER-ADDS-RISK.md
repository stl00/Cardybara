# Offer adds: bank terms on automated access and the connector's never-do list

Issue #1229, part of epic #1226. This is a research note, not legal advice. Sources are public, no-login issuer pages read with WebFetch/WebSearch only. Nothing was opened in a browser or logged in. Anything that could not be read is marked **unknown**.

## Verdict (read this first)

**The terms argue against the feature as designed.** Both issuers now name automated tools and AI agents in their public terms. Amex's text covers the exact case of a browser extension acting on a signed-in page. The risk is unknown, not zero; the owner decision in #1228 should be taken with this note in hand, and the write path (#1230) should not start until it is.

## Sources and checks

Check date for every row: **2026-12-18** (summaries by fetch tool, not a lawyer's reading; re-read the live page before relying on a quote).

| Id | Source | Version shown on the page | Read? |
| --- | --- | --- | --- |
| A1 | Amex US Terms of Service, https://www.americanexpress.com/us/legal-disclosures/website-rules-and-regulations.html | "Last Modified: November 16, 2026" | Read up to character 100000 of about 115500; the tail is unread. |
| A2 | Amex US Offers program terms, https://www.americanexpress.com/en-us/benefits/offers/partner-terms/ | unknown | Not fetched; only a search summary (enroll before spending, one card per offer, enrollment may be limited). The index copy may be about a year old. |
| A3 | Amex agentic commerce (ACE), https://www.americanexpress.com/en-us/company/agentic-commerce/ | unknown | Search summary only. Describes a permitted path for registered agents paying with tokenised credentials. Not a data or offers route (see the ACE note in project memory, 2026-11-17). |
| C1 | Chase Terms of Use, https://www.chase.com/digital/resources/terms-of-use | page shows "Rev. Aug. 2016" at the foot, yet it contains AI-agent text, so the date is **unreliable** | Read. |
| C2 | Chase Digital Services Agreement (PDF), https://www.chase.com/content/dam/legal-agreements/library/en/dsa_la/versions/dsa_la.pdf | unknown (a secondary source says last updated March 2026, unverified) | **Not readable**: the fetch tool could not decode the PDF. Only headings seen: section 9 "Access to Digital Platforms and Services: Login Credentials and Other Sensitive Information", an "Account Aggregation Service" addendum. Contents **unknown**. |
| C3 | Chase Offers terms | not found | **Unknown.** No standalone public page found; general education pages say offers are activated on the card, with per-offer merchant terms. |

Third-party reporting (not issuer terms, not relied on): a law-firm note and press say large banks are moving to block or limit customer-directed AI agents, and that Chase routes aggregator access through its API instead of screen scraping.

## Amex US (A1)

| Clause | What it says (paraphrase, short quote) | What it implies for an offer-add connector |
| --- | --- | --- |
| s.2(e) | Do not "bypass any measures we may use to prevent or restrict access". | Any anti-bot challenge is such a measure: stop, never solve or route around it. |
| s.15 | "Do not share your credentials with any third party ... or any automated tool or AI agent." Amex may block or restrict such a tool, rely on its instructions, and act against the application or account. A "supported service providers using an authenticated access mechanism" path exists, undefined. | The connector never sees credentials, which fits. Consequences are aimed at the account, so account-level risk is real. |
| s.16 | Use of "automated agents (like artificial intelligence systems, bots, crawlers, and similar programmatic tools)" to access or collect data from the Site "for any purpose", public or password-protected, is "strictly prohibited", unless an exception or written authorization applies. | **Main risk.** Not limited to credential sharing or to servers: a script acting in the user's own browser session is plausibly an "automated agent". The term is not defined. The listed exceptions are accessibility tools (assist that user during the session) and search or AI answer services, none of which fit offer adds. |
| s.16 | Agents must "truthfully identify" themselves and follow robots.txt and similar machine-readable controls. | A page-driving extension cannot honestly be unidentifiable; a read or add that looks human may be read as evasion. Whether an extension must declare itself is **unknown**. |
| s.16 | Must not impose "unreasonable load"; no numeric rate is set. | Pace is our own call; stay far below human speed limits. |
| s.16 / s.18 | Amex may deny access to "any user, bot, AI agent, or IP address at any time"; violations may block IP or accounts. | A block is an account-level event for the user, which we cannot undo. |
| "unauthorized agentic transactions" | Used as a condition on exceptions, undefined. | Whether enrolling an offer counts is **unknown**. |

Not stated on the page: whether the user must be present, a request rate, CAPTCHAs.

## Chase (C1)

| Clause | What it says | Implication |
| --- | --- | --- |
| Unauthorized use | Prohibits "robots, spiders, scripts, services, software or any manual or automatic device, tool, or process" for unauthorized entry and use. | "Scripts" is named. Whether a user-directed action counts as "authorized" is **unknown**. |
| Circumvention | No tools "designed to circumvent any restriction, condition, or technological measure that controls access"; no "bypassing or circumventing any access controls or use limits". | Same as Amex: stop on a challenge or use limit. |
| AI agents | An AI agent may not use the systems unless it identifies itself, must "clearly and deterministically label all agentic traffic", must answer truthfully whether it is an agent, and may not act if Chase asked it to refrain. Chase may limit or terminate access "including by technical measures". The user is responsible for the agent's errors. | If the connector counts as an "AI Agent" (undefined; it has no model, but it is automation), labelling traffic and honest answers become requirements. Our design currently has no label. |
| Indemnity | Using Chase systems to reach accounts you do not own triggers an indemnity. | Multi-person use of one signed-in session is out. |

C2 (the Digital Services Agreement) may hold the controlling wording and must be read by a person or with a PDF-capable tool before the decision. Treat Chase as **unknown, leaning restrictive**.

## What this implies

1. Reading (the present product) is in the same terms: Amex s.16 reaches "access or collect data" too. This note does not change the owner's earlier decisions, but #1228 should say so openly.
2. Offer adds are a **write** action in an automation-restricted site. The terms give no exception we can claim; "user directed, in their own signed-in browser" is our argument, not the issuer's wording.
3. The realistic worst case is account restriction or closure by the issuer, which the user bears. No public source found linking offer automation to closures (epic #1226), so risk is unknown.

## Connector never-do list (applies if the owner proceeds)

- Never log in, read, store or type credentials, one-time codes or device confirmations; the user is signed in already.
- Never solve, wait out, retry past or route around a CAPTCHA, challenge, interstitial, "unusual activity" notice or rate-limit page. On any of them: stop the batch, mark that bank `paused`, tell the user once, do not auto-resume.
- Never run unless the user started the action in the PWA and the bank tab is open and visible (no background tabs, no timers, no start from a schedule). Reason: the issuers say nothing on presence, so the safest reading is a person is there.
- Pace: one add at a time, randomized seconds apart (the epic sets the gap and a per-session cap; CI asserts both). No parallel tabs. Never call a bank endpoint the page did not call itself.
- Only one write verb, `add_offer`, on an offer the user chose, on the card the user chose. Never remove an offer, pay, transfer, redeem or change settings.
- Do not hide or fake being automated: no user-agent spoofing, no mimicry of human mouse paths, no stripping of any marker. If a bank requires agent labelling, either label or mark the bank unsupported.
- Per-bank kill switch via the signed recipe; a bank that sends a written objection or an account warning is marked unsupported at once.
- Tell the user plainly, in consent copy, that bank terms restrict automated tools and the account could be restricted.
- Keep the local action log (what was added, when, result); no real merchants or amounts in GitHub issues.

## Open items before #1230 starts

- Read C2 and A1's last 15,500 characters; fetch A2 and find a Chase Offers terms page. Record results here.
- Owner decides, with this note, whether the risk is acceptable (#1228). Raised on #1226.
- Option to ask each issuer for written permission or a supported-provider route (Amex s.15 mentions one); unknown whether one exists for a consumer wallet.
