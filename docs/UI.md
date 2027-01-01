# Layout rules

For anyone who changes a screen in `src/`. The base is Ant Design with the app's own colours (`src/theme.js`; capybara brown, owner 2026-12-29) and Ant Design X for the assistant; these rules say how Cardybara uses them on a phone. `tests/phone-layout.test.mjs` checks the ones marked **(tested)**; `scripts/density-check.mjs` caps how much a first screen holds.

Look things up instead of guessing: `npx -y @ant-design/cli design.md` (design language), `antd doc <component>`, `antd token <component>`, or the same tool as an MCP server (`antd mcp`).

## Say it once
- The phone header carries the brand and global controls. It never repeats the page name. On desktop the sidebar carries the brand. **(tested)**
- A page has one heading. A section with the same meaning as the page has none; its count or note joins the page heading.
- No subtitle that restates the heading. A caveat goes behind an ⓘ.
- The same source or date under two figures is shown once.
- A link to a page the tab bar already opens goes behind the ⓘ, not in the card's header.

## Do not waste a row
- The page heading and its one action share a row. Shorten the button's label before letting it wrap. **(tested)**
- An empty container is not rendered: it still takes its gap. **(tested)**
- Filters: search and Filter on one row, the everyday choices on the next. Rare ones wait behind Filter, which opens by itself while one is on. A chip row scrolls sideways, never wraps. **(tested)**
- A short label and its figure are one row, not a card.
- A row's ⋯ sits on the row's last line of text, not on a line of its own.
- Wrapping is right for sentences and long names. It is a bug for headings, buttons, chips, table headers and short labels.

## Colour
- Colours come from antd tokens (`var(--ant-color-…)`) or the `--cb-` variables, never a hex in a component. `tests/theme-contrast.test.mjs` keeps text on them readable.
- Brown is for the main action, the selection and links. Red is only for overdue and errors. Orange stays on the capybara.

## Words
- The browser add-on that reads bank pages is 插件 (zh-CN and zh-TW) and "Chrome extension" in English, "extension" after the first mention. Users never read 连接器, 連接器, 連結器, "connector", 扩展 or 擴充功能 (扩展程序 only where it quotes Chrome's own page or button); code names, file names, message types and developer docs keep them. **(tested: `tests/plugin-wording.test.mjs`)**
- Where Plaid and the extension appear together, each is called by its own name.

## Brand surfaces
A change to the logo, the colours or the name goes through every surface below, not only the wallet. The PR says for each one: changed, not affected, or left for a named issue. "Unchanged" without an issue is a review finding: the Plaid page kept the old logo and the old blue that way (#1513, #1580).

| Surface | Where | Goes live |
| --- | --- | --- |
| Wallet and its icons | `src/`, `public/`, `web/`, `index.html`, `scripts/web-build.mjs` (manifest, browser colour) | by itself from `main` |
| Pages the gateway serves: Plaid Link, agent consent | `gateway/src/plaidPage.js`, `gateway/src/oauth.js` | only with a gateway deploy (`docs/GATEWAY.md`) |
| Emails and notifications (the name, the icon) | `gateway/src/accounts.js`, `gateway/src/push.js` | only with a gateway deploy |
| Connector: popup, bank guide, icons | `extension-next/` | with a connector release |
| Product site and share images | `site/` | by hand, with the owner's go-ahead |

The logo and the colours of the Plaid page are compared with the wallet's, and in the code of these surfaces the old blue may stay only in the logo and in files named in `tests/theme-contrast.test.mjs`. **(tested)** The test does not read `public/`, and a name or a sentence is not tested at all. Merged is not live: open the live page before calling it done.

## Shapes and space
- Use the 4 px grid: 4, 8, 12, 16, 24.
- Touch targets are at least 44x44 px. Set both sides: `min-height` alone turns a round button into an oval. **(tested)**
- The 44 px is for the finger, not the eye. A tab or chip is drawn 32 to 36 px high inside it, with its text centred; a row's ⋯ has no box on a phone. **(tested)**
- One primary button per screen.

## Components
- Use the library's component before writing one. In the assistant: `Welcome`, `Bubble`, `Prompts` and `Sender` from Ant Design X.
- Exception: the chat history list is our own (`src/ChatHistory.jsx`), with the look of X's `Conversations`, whose 2.10 `li` items a keyboard cannot focus.
- The assistant follows what people know from ChatGPT and Claude (#1546): on a phone one header row (history, brand and model, new chat) in place of the app header, a composer of one line that grows, history from the left with one line per chat, and deleting behind ⋯ with a confirm. **(tested)**
- A card the user holds, named in an answer, carries its art and opens its detail over the chat (`src/cardMentions.js`, #1638). It never guesses: a tier alone ("Gold"), a longer product, or a programme with a card's name ("World of Hyatt") is plain text, and a name that fits two held cards opens a menu. **(tested)**
- A card comparison the assistant worked out on this device is drawn above the text of its answer (`src/chatResults.js`, `src/ChoiceCard.jsx`, #1644), so text that is still being written never moves it. Its figures come from the tool's result, it stays when the text fails, and it is not drawn beside an answer that does not name its card. **(tested)**
- Credits an answer names are listed with it (`src/CreditResult.jsx`, #1647). A row reads and writes the same mark as the Credits page, so the two never differ; one tap marks a credit used and the same button undoes it. A credit counted in uses or with an amount recorded links to the Credits page instead. **(tested)**
- Up to three next questions sit under the latest answer only (`src/nextQuestions.js`, #1646). They are picked in code from what that answer showed, never written by the model, and each has a rule on record to answer it. **(tested)**
- Example questions come from `src/promptSuggestions.js`: only what a rule on record can answer for the cards in the wallet, shown in full, because the text is what gets sent.

## Before opening a PR
Look at screenshots of every changed page at 375 px in zh-CN **and** English, with a full wallet, and ask of each row: is it said elsewhere, and does it need its own row?
