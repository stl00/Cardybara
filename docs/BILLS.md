# Which source a bill comes from

A card's figures can come from the browser plug-in, which reads the bank's own page, and from Plaid. The rule below (#1615) is written once, in `withOneBill` (`src/billSource.js`), and applied by `applyPlaid` (`src/plaidCards.js`). It has no case for one issuer or card.

**The bill is one unit:** `statement`, `minimum`, `due`, `duePartial`, `statementDate` and `paymentStatus` come from one source. They are not chosen field by field, and the time of the read does not decide: Plaid can be read today and still return last month's statement.

1. **The later billing cycle wins.** Compare statement dates when both sources have one, else due dates. A due date printed without a year gets its year from `src/dueYear.js`. Dates up to 7 days apart are the same cycle. If the page gave only a statement date and Plaid only a due date, Plaid's bill is later when it is due at least 49 days (a 28-day cycle and 21 days to pay) after that statement.
2. **No dates to compare:** Plaid's bill is later if its statement closed after the day the page was read, because the page cannot have shown it. Without a statement date, the closing day is taken as 21 days before the due date (the shortest time a US bill allows; Plaid links US cards only).
3. **Same cycle, or still no way to tell:** the plug-in's whole bill stays.
4. **Filling a gap:** Plaid fills a field the page did not give only when the cycle is the same and every figure from the page was read while that cycle was open.
5. **The bank says no payment is due:** that answer stays until Plaid has a statement closed after it was read. Plaid fills nothing into it.

A statement or due date left behind by an earlier page read is not used to compare. If the plug-in holds no bill, Plaid's is used.

**Live amounts** (`balance`, `available`, `creditLimit`) are separate: the newest read wins, each with its own source and date. **What the user typed** is laid on top afterwards (`src/cardEdits.js`).

Tests: `tests/bill-source.test.mjs`.
