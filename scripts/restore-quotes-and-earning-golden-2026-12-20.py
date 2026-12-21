#!/usr/bin/env python3
"""Restore lost issuer quotes and add the facts for golden rows 22 and 23 (#1245, epic #1242).

1. Quotes: where a rule's latest revision no longer carries a quote that an earlier revision had, a new
   superseding revision appends that quote verbatim (and cites its source again). Nothing else changes.
2. Row 22 (Amex Gold restaurants and U.S. supermarkets): a revision adds the issuer's verbatim earning
   sentence (from the `gold-us-earn` page, re-read 2026-12-20), then one adds `spendCap` in the shape
   Freedom Flex already uses and `facets.scope.basis: unknown` (the sentence states no basis).
3. Row 23 (Freedom Flex rotating 5%): a revision records the quote the rule already carries in
   `content.sourceText`, then one adds `facets.unlock: activation-each-period`, which that quote states.

Offline and idempotent: reads and writes only rules.json.
"""
import copy
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
path = root / 'src/data/knowledge/rules.json'
DATE = '2026-12-20'
rules = json.loads(path.read_text(encoding='utf-8'))
chains = {}
for r in rules:
    chains.setdefault(r['id'], []).append(r)
for rows in chains.values():
    rows.sort(key=lambda r: r['revision'])
added = []


def revise(rule_id):
    prev = chains[rule_id][-1]
    new = copy.deepcopy(prev)
    new['revision'] = prev['revision'] + 1
    new['revisionId'] = f"{rule_id}@{DATE}.{new['revision']}"
    new['supersedes'] = prev['revisionId']
    chains[rule_id].append(new)
    added.append(new)
    return new


def quotes_of(r):
    return (r.get('original') or {}).get('quotes', [])


# 1. Quotes lost by an earlier revision and still missing from the latest one.
for rule_id, rows in list(chains.items()):
    head = rows[-1]
    lost = []
    for r in rows[:-1]:
        lost += [q for q in quotes_of(r) if q not in quotes_of(head) and q not in lost]
    if not lost:
        continue
    new = revise(rule_id)
    new['original']['quotes'] += copy.deepcopy(lost)
    for q in lost:
        if q['sourceId'] not in new['evidence']['sourceIds']:
            new['evidence']['sourceIds'].append(q['sourceId'])


def original(title, summary, how, source, quote):
    return {'lang': 'en-US', 'title': title, 'summary': summary, 'howToUse': how,
            'quotes': [{'sourceId': source, 'text': quote}]}


# 2. Amex Gold earning.
GOLD = 'rule.amex-us-us-american-express-gold-card.'
CAP_NOTE = 'After the calendar-year category cap the base rate applies; merchant category exclusions apply.'
HOW = ['Check the card, region and current official terms first.', CAP_NOTE,
       'Then check your own eligibility, enrollment and remaining cap; the knowledge base does not act for you.']
for suffix, title, cap, quote in [
    ('earning-restaurant', 'Restaurants worldwide', 50000,
     'Earn 4X Membership Rewards® points when you dine at restaurants worldwide on up to $50,000 in purchases '
     'per calendar year with the American Express® Gold Card.'),
    ('earning-supermarket', 'U.S. supermarkets', 25000,
     'Earn 4X Membership Rewards® points at U.S. supermarkets on up to $25,000 in purchases per calendar year.'),
]:
    rule_id = GOLD + suffix
    if 'facets' in chains[rule_id][-1]:
        continue
    r = revise(rule_id)
    assert r['terms']['annualSpendCap'] == cap and r['terms']['capCurrency'] == 'USD'
    r['original'] = original(title, CAP_NOTE, HOW, 'gold-us-earn', quote)
    r['content']['translatedFrom'] = 'en-US'
    r['evidence']['checkedAt'] = r['review']['checkedAt'] = DATE
    r['evidence']['supports'].append('original')
    r['review']['reviewAfter'] = '2027-03-20'
    r = revise(rule_id)
    # annualSpendCap/capCurrency stay for shipped builds that read them.
    r['terms']['spendCap'] = {'amount': cap, 'currency': 'USD', 'period': 'calendar-year'}
    r['facets'] = {'scope': {'basis': 'unknown'}}

# 3. Freedom Flex rotating categories.
FLEX = 'rule.chase-us-chase-freedom-flex-credit-card.earning-0'
if 'facets' not in chains[FLEX][-1]:
    r = revise(FLEX)
    quote = r['content']['sourceText']
    assert quote.startswith('Activate each quarter')
    r['original'] = original(
        'Quarterly rotating categories', 'Activate each quarter; 5% on up to $1,500 combined, then 1%.',
        ['Check the card, current official terms and conditions first.',
         'Activate each quarter; 5% on up to $1,500 combined, then 1%.',
         'Your eligibility, activation and remaining cap are not verified; the knowledge base does not act for you.'],
        r['evidence']['sourceIds'][0], quote)
    r['content']['translatedFrom'] = 'en-US'
    r = revise(FLEX)
    r['facets'] = {'unlock': {'type': 'activation-each-period'}}

rules += added
path.write_text(json.dumps(rules, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
print(f'new revisions: {len(added)}')
for r in added:
    print(' ', r['revisionId'])
