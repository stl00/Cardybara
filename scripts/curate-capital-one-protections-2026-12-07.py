#!/usr/bin/env python3
"""Record the Capital One US pages for the 12 cards still never read for protections (#958), checked 2026-12-07.

Runs once and offline. Source: signed-out WebFetch on 2026-12-07 of the issuer product pages below, all under
https://www.capitalone.com/credit-cards/. Quotes are fragments as WebFetch returned them, not checked against a saved
copy; no Guide to Benefits was read, so the rule stays `official-summary` with `amount` null.
Found: Savor Rewards for Students (/savor-student/): extended warranty. Its travel accident insurance needs #323; "Get
  reimbursed" is a rewards redemption and the 24-hour travel assistance line has no coverage type.
Page read, names no protection (manifest protectionChecks rewritten to names-none, 2026-12-07, #958):
  Quicksilver Rewards for Students (/quicksilver-student/);
  Quicksilver Rewards for Good Credit (/quicksilver-good-credit/): WebFetch marks the page truncated, but the marker
    follows the footnotes and site footer, so the card content was read to its end;
  REI Co-op Mastercard (/rei/): links an off-site Mastercard World Elite benefits page, not read;
  BJ's One and BJ's One+ (/bjs-wholesale-club/, one page for both);
  Key Rewards (/thekeyrewards/), Pottery Barn (/potterybarn/), Williams Sonoma (/williams-sonoma/), West Elm (/westelm/);
  Cabela's CLUB (/cabelas/), Bass Pro Shops CLUB (/bass-pro-shops/): the store price match is not a card protection.
Blocked (HTTP 403, not retried another way): rei.com/membership/mastercard and /benefits, bjs.com/bjsone.
Nothing is copied from a sibling card.

Needs opencc-python-reimplemented on PYTHONPATH.
"""
import importlib.util
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import i18n_catalog  # noqa: E402

spec = importlib.util.spec_from_file_location('curate_card_batch', Path(__file__).resolve().parent / 'curate-card-batch.py')
batch_script = importlib.util.module_from_spec(spec)
spec.loader.exec_module(batch_script)

CHECKED, REVIEW_AFTER = '2026-12-07', '2027-03-07'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources, manifest = (load(base / f) for f in ('rules.json', 'sources.json', 'manifest.json'))
tr = i18n_catalog.load(root)


def txt(zh, en):
    tr['en-US'].setdefault(zh, en)
    tr['zh-TW'].setdefault(zh, batch_script.traditional(zh))
    return zh


PID = 'capital-one-us-savor-rewards-for-students'
SRC = 'card-' + PID
ID = f'rule.{PID}.protection-extended-warranty'
if any(r['id'] == ID for r in rules):
    raise SystemExit(f'already applied: {ID}')
ZH = '产品页称符合资格的商品用该卡购买可获额外保修。官网产品页仅列出名称，金额上限、除外责任和理赔条件须查完整保障指南。'
EN = 'The product page says eligible items bought with the card get additional warranty protection. It states no limit.'
HOW_ZH = '该条目仅为官网产品页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official product page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
sources.append({'id': SRC, 'url': 'https://www.capitalone.com/credit-cards/savor-student/',
                'title': 'Capital One · Savor Rewards for Students 官方产品页', 'checkedAt': CHECKED, 'authority': 'official'})
market = next(r['market'] for r in rules if PID in r.get('productIds', []))
rules.append({
    'id': ID, 'revision': 1, 'revisionId': f'{ID}@{CHECKED}.1', 'supersedes': None,
    'status': 'published', 'kind': 'benefit', 'productIds': [PID], 'market': market, 'category': 'protection',
    'scenarioIds': ['shopping'], 'programmeIds': [],
    'content': {'title': '延长保修', 'summary': txt(ZH, EN), 'howToUse': [ZH, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
    'original': {'lang': 'en-US', 'title': 'Extended Warranty', 'summary': EN, 'howToUse': [HOW_EN],
                 'quotes': [{'sourceId': SRC, 'text': "You'll get additional warranty protection at no charge on eligible items that are purchased with your credit card."}]},
    'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
              'coverage': {'type': 'extended-warranty', 'basis': None, 'requiresCardPayment': None, 'exclusions': []}},
    'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
    'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': ZH},
    'evidence': {'sourceIds': [SRC], 'checkedAt': CHECKED, 'verification': 'official-summary',
                 'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
    'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
    'personalState': 'not-in-public-knowledge',
})
del manifest['protectionChecks'][PID]
for p in ('quicksilver-rewards-for-students', 'quicksilver-rewards-for-good-credit', 'rei-co-op-mastercard',
          'bj-s-one-mastercard', 'bj-s-one-plus-mastercard', 'key-rewards-visa-card', 'pottery-barn-key-rewards-visa-card',
          'williams-sonoma-key-rewards-visa-card', 'west-elm-key-rewards-visa-card', 'cabela-s-club-card',
          'bass-pro-shops-club-card'):
    manifest['protectionChecks']['capital-one-us-' + p] = {'outcome': 'names-none', 'checked': CHECKED, 'ref': '#958'}
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.capital-one-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added 1')
