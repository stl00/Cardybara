#!/usr/bin/env python3
"""Re-check the overdue rules and the rules that end on 2026-12-31 (#1204), checked 2026-12-18.

Runs once and offline. Method: signed-out WebFetch of public issuer pages only (no browser, no login, no forms, no
third-party summaries; one WebSearch was used only to find the public Hilton Aspire terms URL). WebFetch returns
extracted sentences, not a saved copy, so quotes were compared with what it returned, not with a stored page.

Scope is the current (highest) revision of each published rule whose `review.reviewAfter` < 2026-12-18 or whose
`validity.effectiveThrough` is 2026-12-31: 52 rules (the issue counted 57 because it also counted superseded revisions).

Unchanged (source still says what the rule says): the content is not touched. Knowledge is bitemporal (a rule whose
`evidence.checkedAt` is later than the day asked about is hidden, and tests and the assistant replay earlier days), so
the renewal is recorded as a new revision that supersedes the old one with identical content: `evidence.checkedAt`,
`review.checkedAt`, and `terms.coupon.review.checkedAt` become 2026-12-18, `review.reviewAfter`
= +90 days. The superseded revision keeps its old dates. For the rules that end on
2026-12-31 the issuer pages still show the same end date and no renewal, so the rules are left to expire.

Hilton Aspire flight and resort credits: the global.americanexpress.com benefit pages show only a login shell, so the two
rules now cite the public application terms page and their quotes come from it.

Not renewed (dates left as they were, listed in the PR):
- rule.hsbc-hk.rewardcash.channel-1: the cited redeem page returns 404.
- rule.hsbc-hk.rewardcash.channel-4: the Reward+ app page does not mention offset or registration records.
- rule.boa-us-atmos-rewards-summit-visa-infinite.partner-fees: the cited newsroom page has no readable body.
- rule.hsbc-hk-hk-pulse-dual-currency-diamond.mobile: the page now says the card offers up to 5% RewardCash from
  2027-01-01, so the "up to 4.4%" wording needs a revision (follow-up issue).
"""
import json
from datetime import date, timedelta
from pathlib import Path

CHECKED = '2026-12-18'
REVIEW_AFTER = (date.fromisoformat(CHECKED) + timedelta(days=90)).isoformat()
base = Path(__file__).resolve().parents[1] / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources = load(base / 'rules.json'), load(base / 'sources.json')

NOT_RENEWED = {
    'rule.hsbc-hk.rewardcash.channel-1',
    'rule.hsbc-hk.rewardcash.channel-4',
    'rule.boa-us-atmos-rewards-summit-visa-infinite.partner-fees',
    'rule.hsbc-hk-hk-pulse-dual-currency-diamond.mobile',
}
# Cited pages that could not be read on CHECKED; their source dates stay as they were.
UNREAD_SOURCES = {'coupon-ms-product-20261029', 'hsbc-redeem', 'hsbc-app', 'atmos-us'}
HILTON_NEW = 'coupon-aspire-terms-20261218'
HILTON_OLD = {'coupon-aspire-flight-20261029', 'coupon-aspire-resort-20261029'}
HILTON_RULES = {'rule.amex-us-us-hilton-honors-aspire-card.flight', 'rule.amex-us-us-hilton-honors-aspire-card.resort'}
HILTON_QUOTE = {
    'However, the total amount of statement credits for eligible purchases will not exceed $200 per Card Account per calendar year.':
        'can receive up to a total of $50 in statement credits each calendar quarter, for up to $200 annually for eligible purchases of airfare made directly with an airline',
}

latest = {}
for r in rules:
    if r['id'] not in latest or r['revision'] > latest[r['id']]['revision']:
        latest[r['id']] = r
due = [r for r in latest.values() if r['status'] == 'published'
       and (r['review']['reviewAfter'] < CHECKED or r['validity']['effectiveThrough'] == '2026-12-31')]

import copy
touched, read, added = 0, set(), {}
for old in due:
    if old['id'] in NOT_RENEWED:
        continue
    r = copy.deepcopy(old)
    r['revision'] = old['revision'] + 1
    r['revisionId'] = f"{old['id']}@{CHECKED}.{r['revision']}"
    r['supersedes'] = old['revisionId']
    added[old['revisionId']] = r
    if r['id'] in HILTON_RULES:
        text = json.dumps(r, ensure_ascii=False)
        for old in HILTON_OLD:
            text = text.replace(old, HILTON_NEW)
        for old, new in HILTON_QUOTE.items():
            text = text.replace(old, new)
        r.clear()
        r.update(json.loads(text))
    r['evidence']['checkedAt'] = CHECKED
    r['review']['checkedAt'] = CHECKED
    r['review']['reviewAfter'] = REVIEW_AFTER
    coupon = (r.get('terms') or {}).get('coupon')
    if coupon and coupon.get('review'):
        coupon['review']['checkedAt'] = CHECKED
    read.update(s for s in r['evidence']['sourceIds'] if s not in UNREAD_SOURCES)
    touched += 1

if not any(s['id'] == HILTON_NEW for s in sources):
    sources.append({
        'id': HILTON_NEW,
        'title': 'Amex Hilton Aspire 官方公开申请条款页（机票与 Resort 抵扣）',
        'url': 'https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/hilton-honors-aspire-credit-card/26129-10-0',
        'checkedAt': CHECKED,
        'authority': 'official',
    })
# Existing sources keep their `checkedAt`: tests pin it for cards added on earlier days, and the check date lives in each
# rule's `evidence.checkedAt`.

out = []
for r in rules:
    out.append(r)
    if r['revisionId'] in added:
        out.append(added[r['revisionId']])
rules = out
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
print(f'renewed {touched} of {len(due)} current rules')
