#!/usr/bin/env python3
"""Mark the two Citi "your choice of up to 2 brands" credits with facets.requiresChoice (#1248, epic #1242).

The issuer text (Citi Strata Elite and Citi AAdvantage Globe card pages, as already quoted in the rules) says the
cardholder picks up to two brands; it does not say how often the pick may change, so frequency stays `unknown`.
The wallet never guesses the choice. One new revision per rule; quotes, amounts and dates unchanged. Idempotent.
"""
import copy
import json
from pathlib import Path

path = Path(__file__).resolve().parents[1] / 'src/data/knowledge/rules.json'
DATE = '2027-01-02'
IDS = ['rule.citi-us-citi-strata-elite-card.splurge', 'rule.citi-us-citi-aadvantage-globe-card.brand-credit']
rules = json.loads(path.read_text(encoding='utf-8'))
latest = {}
for r in rules:
    if r['id'] not in latest or r['revision'] > latest[r['id']]['revision']:
        latest[r['id']] = r
added = []
for rid in IDS:
    r = latest[rid]
    if 'requiresChoice' in r['facets']:
        continue
    new = copy.deepcopy(r)
    new['revision'] = r['revision'] + 1
    new['revisionId'] = f"{rid}@{DATE}.{new['revision']}"
    new['supersedes'] = r['revisionId']
    new['facets']['requiresChoice'] = {'what': 'merchant', 'frequency': 'unknown'}
    added.append(new)
tail = 0
while rules[len(rules) - 1 - tail]['id'].endswith('.housing-points'):
    tail += 1
rules[len(rules) - tail:len(rules) - tail] = added
path.write_text(json.dumps(rules, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
print(len(added), 'new revisions')
