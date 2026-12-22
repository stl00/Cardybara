#!/usr/bin/env python3
"""Atmos Summit Alaska Lounge passes: two per calendar quarter, not eight in one calendar-year cycle.

Runs once and offline. The Bank of America product page (signed-out WebFetch, 2026-12-22) says "Receive 8 Alaska Lounge
passes every calendar year (2 per quarter)." The previous revision cited only the press release, which gives the yearly
total. The page does not state expiry, guest or flight rules, so the rule still says to check the program terms.
"""
import copy
import json
from datetime import date, timedelta
from pathlib import Path

CHECKED = '2026-12-22'
RULE = 'rule.boa-us-atmos-rewards-summit-visa-infinite.lounge'
SOURCE = 'ftf-boa-us-atmos-rewards-summit-visa-infinite'
ZH = '每季度2张，全年共8张；有效期、航班和携客要求以计划细则为准。'
path = Path(__file__).resolve().parents[1] / 'src/data/knowledge/rules.json'
rules = json.loads(path.read_text())

index = max((i for i, r in enumerate(rules) if r['id'] == RULE), key=lambda i: rules[i]['revision'])
old = rules[index]
if old['terms']['period'] == 'calendar-quarter':
    raise SystemExit('already applied')
r = copy.deepcopy(old)
r['revision'] = old['revision'] + 1
r['revisionId'] = f"{RULE}@{CHECKED}.{r['revision']}"
r['supersedes'] = old['revisionId']
r['content']['summary'] = ZH
r['content']['howToUse'][1] = ZH
r['conditions']['unparsedText'] = ZH
r['original']['summary'] = ('Two passes each calendar quarter, eight a year, to any Alaska Lounge; '
                            'validity, flight and guest rules follow the program terms.')
r['original']['howToUse'] = ['Use each quarter\'s two passes in that quarter; check the program terms for expiry.']
r['original']['quotes'].append({'sourceId': SOURCE, 'text': 'Receive 8 Alaska Lounge passes every calendar year (2 per quarter).'})
r['terms'].update(period='calendar-quarter', quantity=2)
r['facets']['quota'] = {'uses': 2, 'period': 'calendar-quarter'}
r['evidence'].update(sourceIds=[*old['evidence']['sourceIds'], SOURCE], checkedAt=CHECKED)
r['review'].update(checkedAt=CHECKED, reviewAfter=(date.fromisoformat(CHECKED) + timedelta(days=90)).isoformat())
rules.insert(index + 1, r)
path.write_text(json.dumps(rules, ensure_ascii=False, indent=2) + '\n')

# The app reads knowledge as of the manifest day, so a later-dated revision stays hidden until that day moves (#1235,
# #1279 and #1305 left it at 2026-12-17; their revisions take effect with this bump too).
manifest_path = path.with_name('manifest.json')
manifest = json.loads(manifest_path.read_text())
manifest.update(snapshotId=f'cardybara-public-knowledge-{CHECKED}.atmos-lounge', asOf=CHECKED)
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
print(r['revisionId'])
