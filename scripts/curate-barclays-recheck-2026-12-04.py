#!/usr/bin/env python3
"""Barclays US batch 22 re-read against the public, signed-out product pages (#742), 2026-12-04.

All 28 product pages cited by docs/knowledge/card-batches/batch-22.json were fetched on CHECKED with curl (no browser, no
login, no form, no cookies) and kept outside the repo: the raw HTML as DIR/<page>.html and its visible text (script and
style removed, tags stripped, entities decoded) as DIR/<page>.txt. Both --pages runs were then made against that text:

  python3 scripts/curate-card-batch.py docs/knowledge/card-batches/batch-22.json --pages DIR
  python3 scripts/curate-barclays-2026-11-27.py --pages DIR

Every batch quote and every foreign-fee quote is in the page text except two, which differ only by a full stop the page
does not have. Those get a revision 2 with the page's wording; no number changed. Fees, earn rates and the facts left
unknown (View annual fee, the foreign fee for View and the Gap Inc. cards, Wyndham Rewards Earner dining/grocery) read the
same as on 2026-11-27.

The sources of the 28 compared pages get CHECKED. Runs once and offline; rerunning is not a new check.
"""
import copy
import json
from pathlib import Path

CHECKED, REVIEW_AFTER = '2026-12-04', '2027-03-04'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')

PREMIER = 'rule.barclays-us-wyndham-rewards-earner-premier-card'
# rule id -> (wording in revision 1, wording in the page text fetched on CHECKED)
FIXES = {
    f'{PREMIER}.meal-delivery': ('up to $10 per month and $120 in the aggregate per calendar year.',
                                 'up to $10 per month and $120 in the aggregate per calendar year'),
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
