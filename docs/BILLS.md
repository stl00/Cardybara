# Which source a bill comes from

A card's figures can come from the browser plug-in, which reads the bank's own page, and from Plaid. The rule below (#1615) is written once, in `withOneBill` (`src/billSource.js`), and applied by `applyPlaid` (`src/plaidCards.js`). It has no case for one issuer or card.

**The bill is one unit:** `statement`, `minimum`, `due`, `duePartial`, `statementDate` and `paymentStatus` come from one source. They are not chosen field by field, and the time of the read does not decide: Plaid can be read today and still return last month's statement.

1. **The later billing cycle wins.** Compare statement dates when both sources have one, else due dates. A due date printed without a year gets its year from `src/dueYear.js`; a due text without a date counts as none. Dates up to 7 days apart are the same cycle.
2. **One source gives only a statement date, the other only a due date:** a due date 14 to 41 days after the closing day is that statement's; from 49 days on (a 28-day cycle and 21 days to pay) it is a later one's; on or before the closing day it is an earlier one's. Anything else is not certain, except that 42 days or more after the page's closing day is the next bill: nobody gets six weeks to pay. Plaid's own due date is held to the same test against its own statement date: some banks give the next due date with the last statement, and such a date does not place Plaid's bill. It fills one gap only: the missing due date of the page's bill, when every figure on the page is proven to be of that next statement.
3. **The page's bill has no date:** the day it was read says which statement it can have shown. Read before Plaid's statement closed, or in the 2 days it can take to appear: Plaid's bill. Read after that, up to 25 days after closing or to the due date: the same cycle. If Plaid gives no closing day, it is taken as 21 days before the due date, the latest it can be.
4. **Same cycle, or still no way to tell:** the plug-in's bill stays, if it has a due date or gets Plaid's by rule 6. If it would be left without one, Plaid's whole bill is shown instead, because a bill without a due date reminds nobody. This holds until the page was read on a day when the next statement must have been out (33 days after Plaid's closing day, or 12 days after its due date when it gives no closing day). It does not apply when Plaid's due date is not after its own closing day. From then on, or when the page's statement is proven later, the page's bill is shown and its due date is unknown.
5. **Leftovers go:** the plug-in keeps the newest reading of each field, so a partial read can leave last month's figures beside this month's. What was read before the bill's statement closed or in the 2 days after, or was due by the closing day, is dropped. What was read together with the page's own date of the cycle always stays. When a newer figure was read after the next statement must have closed, the older date goes, with everything read by then.
6. **Filling a gap:** Plaid fills a field the page did not give only when the cycle is the same and every figure from the page is proven to be of it: read together with a date of that cycle, or on a day that allows no other.
7. **The bank says no payment is due, or shows a statement of zero:** it is about the closing day the page printed with it, by rules 1 and 2; without one, rule 3 decides. Plaid fills nothing into it.

If the plug-in holds no bill, Plaid's is used, unless the page gave a later statement date: then the new bill is unread. In doubt between hiding a bill and showing it once more, it is shown.

**Live amounts** (`balance`, `available`, `creditLimit`) are separate: the newest read wins, each with its own source and date. **What the user typed** is laid on top afterwards (`src/cardEdits.js`).

A bill without a due date is never shown as nothing due: the card says 还款日未知, and the overview lists it as one to check. It has no reminder, because there is no day to count to.

One case counts as completely read without a due date (#1633): the plug-in opened the card's own page, nothing is billed there (a statement of zero, or a balance of zero with no statement printed), no positive minimum is shown, and every missing field is `not_on_page`. The rule is `notPrinted` in `extension-next/completeness.js`. The wallet then says 银行没有显示还款日. It still never says that no payment is due, because the bank did not say so.

Tests: `tests/bill-source.test.mjs`, `tests/nothing-billed.test.mjs`.
