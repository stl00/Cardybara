# Layout rules

For anyone who changes a screen in `src/`. The base is Ant Design (default theme) and Ant Design X for the assistant; these rules say how Cardybara uses them on a phone. `tests/phone-layout.test.mjs` checks the ones marked **(tested)**; `scripts/density-check.mjs` caps how much a first screen holds.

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

## Shapes and space
- Use the 4 px grid: 4, 8, 12, 16, 24.
- Touch targets are at least 44x44 px. Set both sides: `min-height` alone turns a round button into an oval. **(tested)**
- One primary button per screen.

## Components
- Use the library's component before writing one. In the assistant: `Welcome`, `Bubble`, `Prompts` and `Sender` from Ant Design X.
- Exception: the chat history list is our own. X's `Conversations` (2.10) renders plain `li` items that a keyboard cannot focus.

## Before opening a PR
Look at screenshots of every changed page at 375 px in zh-CN **and** English, with a full wallet, and ask of each row: is it said elsewhere, and does it need its own row?
