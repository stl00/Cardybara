#!/usr/bin/env python3
"""Barclays US batch 22 re-read against the public, signed-out product pages (#742), 2026-12-03.

All 28 product pages cited by docs/knowledge/card-batches/batch-22.json were read with WebFetch on CHECKED. WebFetch returns
converted page text and reports wording; it is not a byte-for-byte capture (that is #745). Every batch quote and every
foreign-fee quote was reported present, except three that differ in punctuation or letter case. Those get a revision 2 with
the page's wording; no number changed. Fees, earn rates and the facts left unknown (View annual fee, the foreign fee for View
and the Gap Inc. cards, Wyndham Rewards Earner dining/grocery) read the same as on 2026-11-27.

The sources of every re-read page get CHECKED. Runs once and offline; rerunning is not a new check.
After it, both --pages runs pass against the saved page text:

  python3 scripts/curate-card-batch.py docs/knowledge/card-batches/batch-22.json --pages DIR
  python3 scripts/curate-barclays-2026-11-27.py --pages DIR
"""
import copy
import json
from pathlib import Path

CHECKED, REVIEW_AFTER = '2026-12-03', '2027-03-03'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')

PREMIER = 'rule.barclays-us-wyndham-rewards-earner-premier-card'
# rule id -> (wording in revision 1, wording on the page read on CHECKED)
FIXES = {
    f'{PREMIER}.meal-delivery': ('up to $10 per month and $120 in the aggregate per calendar year.',
                                 'up to $10 per month and $120 in the aggregate per calendar year'),
    f'{PREMIER}.global-entry': ('Up to $120: Statement Credit after applying for TSA Precheck or Global Entry',
                                'Up to $120: Statement Credit after applying for TSA PreCheck or Global Entry'),
    'rule.barclays-us-jetblue-business-card.foreign-transaction-fee': ('No foreign transaction fees on international purchases.',
                                                                      'No foreign transaction fees on international purchases'),
}


def main():
    rules, sources, manifest = (load(base / f) for f in ('rules.json', 'sources.json', 'manifest.json'))
    batch = load(root / 'docs/knowledge/card-batches/batch-22.json')
    for id, (old, new) in FIXES.items():
        prev = sorted((r for r in rules if r['id'] == id), key=lambda r: r['revision'])
        if not prev:
            raise SystemExit(f'{id} not found')
        last = prev[-1]
        if last['evidence']['checkedAt'] >= CHECKED:
            raise SystemExit(f'already applied: {id}')
        if last['content']['sourceText'] != old:
            raise SystemExit(f'{id}: expected {old!r}, found {last["content"]["sourceText"]!r}')
        rule = copy.deepcopy(last)
        rev = last['revision'] + 1
        rule.update({'revision': rev, 'revisionId': f'{id}@{CHECKED}.{rev}', 'supersedes': last['revisionId']})
        rule['content']['sourceText'] = new
        for quote in rule.get('original', {}).get('quotes', []):
            if quote['text'] == old:
                quote['text'] = new
        rule['evidence']['checkedAt'] = CHECKED
        rule['review'].update({'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER})
        rules.append(rule)

    pids = [c['id'] for c in batch['cards']]
    reread = {f'card-{pid}' for pid in pids} | {f'ftf-{pid}' for pid in pids}
    bumped = 0
    for source in sources:
        if source['id'] in reread:
            source['checkedAt'] = CHECKED
            bumped += 1
    manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.barclays-recheck'
    manifest['asOf'] = CHECKED
    write(base / 'rules.json', rules)
    write(base / 'sources.json', sources)
    write(base / 'manifest.json', manifest)
    print('revised', len(FIXES), 'sources re-read', bumped)


if __name__ == '__main__':
    main()
