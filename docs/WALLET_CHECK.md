# Wallet check

After a new web version is live, the wallet checks itself on a real wallet, on the device, against rules that hold for every wallet (#1618, owner 2026-12-29). It exists because faults such as a duplicated card (#1614) or a bill mixed from two cycles (#1615) pass every synthetic test that nobody thought to write.

It is **off for every user**. There is no setting and no link for it, and synced data or a backup cannot switch it on. Off, its code does not run (the service worker keeps the file with the rest of the app).

## Switch it on, off, and read it

In the browser that holds the wallet, open https://cardybara.dev, open the developer console, and run one of:

```js
localStorage.setItem('cardybara-wallet-check-v1','{"on":true}');location.reload()   // on
localStorage.removeItem('cardybara-wallet-check-v1')                                // off
localStorage.getItem('cardybara-wallet-check-v1')                                   // the last result
```

- Use it in **one** browser, a desktop one with the connector, so that all three sources are checked. Two would report for the same version, and nothing says which one a result came from.
- It runs when a version is first opened there, then at most once a day; a check that did not finish runs again at each opening. It waits until the connector, Plaid and the first sync have answered and no bank read is running, waits 3 more seconds, then watches the wallet for 60 seconds. Leave the page visible for about two minutes, on Overview or Wallet: the check waits on any other page, because the text rule reads only those. Time in a hidden tab or asleep does not count, and the 60 seconds start again.
- The last result: `version`, `finished`, `at`, and `counts` with one number per rule; all zeros means every rule holds. No `at` means no report was delivered yet; the next opening tries again. What never settles within 15 visible minutes is reported with `finished: false`, and the next opening checks again.
- **No result is not a pass.** Say `not_run`. The gateway's weekly report names each version that was live for 24 hours without a check.

## What leaves the device

One request, `POST /v1/wallet-check`, with exactly `version`, `finished` and `counts` (rule code to a number from 0 to 99). `src/walletCheckReport.js` is the allow-list of both sides. Nothing says which card, bank or person it was. The issue and the weekly report are on GitHub, in a **public** repository: anyone can read the version, codes and counts. `PRIVACY.md`, "Wallet check", is the promise to users; a change to the body changes both.

## The rules

`src/walletInvariants.js`, pure: facts in, counts per code out.

| Code | Holds when | Counts |
|---|---|---|
| `duplicate_card` | one card has one row, in the shown wallet and in the stored cards. The same card: the same bank and the same digits by `sameDigits` (`src/sameCard.js`), a 4-digit and a 5-digit number included. A pair the user said are two cards is fine, and so are a 4-digit and a 5-digit row that are two different known products or that only the user can pair | pairs |
| `row_count_changed` | the number of rows is the same when the sources have first settled and for the next 60 seconds. A card the user adds or removes on this device starts the minute again | the largest difference |
| `bill_mixed` | the bill fields of a card come from one source and one cycle, and are what `withOneBill` (`src/billSource.js`) picks. What the user typed may stand beside a reading | cards |
| `plaid_unplaced` | every Plaid card fills exactly one row, or is one the wallet lists as unplaced: removed by the user, too few digits, another currency, the same card linked twice, or two rows with its digits | Plaid cards |
| `partial_unnamed` | a card the connector calls partly read has a named missing field, and that field was not read in the same run | cards |
| `handled_returned` | a bill marked as handled is not shown as unpaid again for the same cycle, also after its row was folded into another | cards |
| `bad_value` | no amount or date is `NaN`, `undefined` or impossible, and no such word is on the page | cards, and the words found |

Known limits:
- `bill_mixed` compares two sources only by the same kind of date. Where they share none, it relies on `withOneBill` alone.
- Two cards of one bank with exactly the same last digits count as `duplicate_card` until the user has answered that they are two cards.
- A card added on another device during the 60 seconds counts as `row_count_changed`. The next healthy check closes the issue.
- A connector older than #1617 still names a due date it did read as missing, which counts as `partial_unnamed`. Update the connector first.

## When it fails

The hourly gateway run opens one issue (a new one at most once in 24 hours) with the version, codes and counts. It cannot say which card: look on the device.

1. Find the cause there, by hand. Real data never goes into Git, an issue, a test or a message.
2. State the fault as a general rule about any wallet, and write a synthetic wallet that has it (`tests/wallet-invariants.test.mjs`; the generated wallets are in the same file).
3. Fix the product, never the rule, unless the rule is wrong for some legitimate wallet. Then change the rule with a synthetic wallet that shows why.
4. The next healthy check of the same or a newer version closes the issue.

A new rule needs its code in `RULES`, a passing and a failing synthetic wallet, a row in the table above, and the gateway deployed before the web build.
