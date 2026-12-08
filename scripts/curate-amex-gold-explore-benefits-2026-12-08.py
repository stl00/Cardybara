#!/usr/bin/env python3
"""Add Gold Card extended warranty and revise its purchase protection from Amex's public benefit guide (#326), checked 2026-12-08.

Runs once and offline. Source: signed-out WebFetch of americanexpress.com/en-us/account/get-started/gold/explore-benefits
(no browser, no login, no forms, no third-party summaries). Quotes are fragments as WebFetch returned them, not checked
against a saved copy, and the Guide to Benefits was not read, so both rules stay `official-summary`.
Purchase protection revision 1 (2026-11-17) said damage or theft; this page, and the page revision 1 cited
(get-started/gold/uncover-your-benefits, re-read the same day), say "damaged, stolen, or lost". Neither states a limit.
Trip delay, baggage and rental text on the page adds nothing beyond the recorded rules; it names no underwriter for
rental, baggage, purchase protection or extended warranty.
Still unknown on 2026-12-08: the Platinum guide (get-started/platinum, theplatinumcard, platinumcard, consumerplatinum
and platinum?searchresult= all "Parse Error: Header overflow"), and the same error for the slugs graphite,
graphitebusiness, hiltonhonorsbusiness, marriottbonvoybusiness and businessgreenrewards (#447).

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

CHECKED, REVIEW_AFTER = '2026-12-08', '2027-03-08'
PID = 'amex-us-us-american-express-gold-card'
SID = f'card-{PID}-explore-benefits'
URL = 'https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits'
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


HOW_ZH = '该条目仅为官网公开权益页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official public benefits page; the Guide to Benefits controls. Check the limits, exclusions and claim requirements before relying on it.'
SPECS = {
    'purchase-protection': (
        'purchase-protection', '购物保障', 'Purchase Protection',
        '官网会员权益页列出购物保障（Purchase Protection）：无需登记，承保意外损坏、被盗或遗失，自购买日起最长 90 天，并注明“Coverage Limits Apply”。页面未写赔付额、主要或次要保障和承保方；具体条件和除外责任须查完整保障指南。',
        'The public benefits page says Purchase Protection needs no enrollment and covers Covered Purchases made on the Eligible Card that are accidentally damaged, stolen or lost, for up to 90 days from the purchase date. It states no limit amount, primary or secondary basis, or underwriter.',
        ['when they’re accidentally damaged, stolen, or lost', 'up to 90 days from the Covered Purchase date', 'Coverage Limits Apply']),
    'extended-warranty': (
        'extended-warranty', '延长保修', 'Extended Warranty',
        '官网会员权益页写明延长保修（Extended Warranty）：用符合资格的卡购买的受保商品，原厂保修期最多可延长 1 年。页面未写赔付额、适用的原厂保修年限、购买地区和承保方；具体条件和除外责任须查完整保障指南。',
        'The public benefits page says Extended Warranty can extend the Original Manufacturer’s Warranty by up to one extra year for Covered Purchases made on the Eligible Card. It states no limit amount, warranty length condition, purchase location or underwriter.',
        ["Can extend the Original Manufacturer's Warranty for up to one extra year"]),
}
if any(s['id'] == SID for s in sources):
    raise SystemExit(f'already applied: {SID}')
sources.append({'id': SID, 'url': URL, 'title': 'Amex US Gold · 会员权益指南（未登录公开内容）', 'checkedAt': CHECKED, 'authority': 'official'})
market = next(r['market'] for r in rules if r['id'] == f'rule.{PID}.fee-primary')
for key, (ctype, zh_title, en_title, zh, en, quotes) in SPECS.items():
    id = f'rule.{PID}.{key}'
    prev = sorted((r for r in rules if r['id'] == id), key=lambda r: r['revision'])
    rev = prev[-1]['revision'] + 1 if prev else 1
    rules.append({
        'id': id, 'revision': rev, 'revisionId': f'{id}@{CHECKED}.{rev}', 'supersedes': prev[-1]['revisionId'] if prev else None,
        'status': 'published', 'kind': 'benefit', 'productIds': [PID], 'market': market, 'category': 'protection',
        'scenarioIds': ['shopping'], 'programmeIds': [],
        'content': {'title': zh_title, 'summary': txt(zh, en), 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
        'original': {'lang': 'en-US', 'title': en_title, 'summary': en, 'howToUse': [HOW_EN],
                     'quotes': [{'sourceId': SID, 'text': q} for q in quotes]},
        'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                  'coverage': {'type': ctype, 'basis': None, 'requiresCardPayment': None, 'exclusions': []}},
        'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
        'evidence': {'sourceIds': [SID], 'checkedAt': CHECKED, 'verification': 'official-summary',
                     'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    })
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.amex-gold-explore-benefits-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', len(SPECS))
