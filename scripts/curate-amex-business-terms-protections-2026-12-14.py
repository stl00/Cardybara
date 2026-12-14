#!/usr/bin/env python3
"""Record the protections on Amex's public business card application terms pages (#447), checked 2026-12-14.

Runs once and offline. Same method as curate-amex-bcp-delta-blue-protections-2026-11-17.py (signed-out WebFetch of
public americanexpress.com "Terms, Conditions & Disclosures" pages; no browser, no login, no forms, no third-party
summaries; search results were used only to find the URLs). Quotes are sentences as WebFetch returned them, not checked
against a saved copy. The pages name the protections and, except for Return Protection, who provides them, but state no
limit, so every rule is `official-summary` with `amount` null. Car Rental Loss and Damage on Business Platinum is
already recorded from the fuller Description of Coverage PDF (#599) and is not repeated. Cell Phone Protection is on the
Business Platinum and Business Gold pages but is left to #323.
Still not readable on 2026-12-14, so left unknown: personal Green (get-started pages redirect to a navigation-only
benefits dashboard; no working application terms URL was found).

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

CHECKED, REVIEW_AFTER = '2026-12-14', '2027-03-14'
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


NOTE_ZH = '官网条款页未写赔付额、触发条件和除外责任；具体条件须查完整保障指南。'
HOW_ZH = '该条目仅为官网公开条款页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official public terms page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
NHIC = 'Coverage is provided by New Hampshire Insurance Company, an AIG Company, at no-additional-cost to the Card Member.'
SEC = 'This benefit provides secondary coverage.'
AEA = lambda name: [f'{name} is underwritten by AMEX Assurance Company.', 'Subject to additional terms, conditions and exclusions.']
# key -> (type, scenario, basis, zh title, en title, zh, en, quotes)
SPECS = {
    'trip-cancel': ('trip-cancellation', 'travel', 'secondary', '行程取消与中断保障', 'Trip Cancellation and Interruption Insurance',
                    f'条款页列出行程取消与中断保险（Trip Cancellation and Interruption Insurance），称属次要保障，承保方为 New Hampshire Insurance Company（AIG 旗下）。{NOTE_ZH}',
                    'The terms page lists Trip Cancellation and Interruption Insurance, says it is secondary coverage, and names New Hampshire Insurance Company, an AIG Company, as the provider. It states no limit.',
                    [NHIC, SEC]),
    'trip-delay': ('trip-delay', 'travel', 'secondary', '旅行延误保障', 'Trip Delay Insurance',
                   f'条款页列出旅行延误保险（Trip Delay Insurance），称属次要保障，承保方为 New Hampshire Insurance Company（AIG 旗下）。{NOTE_ZH}',
                   'The terms page lists Trip Delay Insurance, says it is secondary coverage, and names New Hampshire Insurance Company, an AIG Company, as the provider. It states no limit.',
                   [NHIC, SEC]),
    'lost-luggage': ('lost-luggage', 'travel', None, '行李保险计划', 'Baggage Insurance Plan',
                     f'条款页列出行李保险计划（Baggage Insurance Plan），承保方为 AMEX Assurance Company。{NOTE_ZH}',
                     'The terms page lists the Baggage Insurance Plan and names AMEX Assurance Company as the underwriter. It states no limit.',
                     AEA('Baggage Insurance Plan')),
    'rental': ('rental-car', 'ground-transport', None, '租车损坏保障', 'Car Rental Loss and Damage Insurance',
               f'条款页列出租车损失与损坏保险（Car Rental Loss and Damage Insurance），承保方为 AMEX Assurance Company；页面未写明属于主要还是次要保障。{NOTE_ZH}',
               'The terms page lists Car Rental Loss and Damage Insurance and names AMEX Assurance Company as the underwriter. It does not say whether the coverage is primary or secondary.',
               AEA('Car Rental Loss and Damage Insurance')),
    'purchase-protection': ('purchase-protection', 'shopping', None, '购物保障', 'Purchase Protection',
                            f'条款页列出购物保障（Purchase Protection），承保方为 AMEX Assurance Company。{NOTE_ZH}',
                            'The terms page lists Purchase Protection and names AMEX Assurance Company as the underwriter. It states no limit.',
                            AEA('Purchase Protection')),
    'extended-warranty': ('extended-warranty', 'shopping', None, '延长保修', 'Extended Warranty',
                          f'条款页列出延长保修（Extended Warranty），承保方为 AMEX Assurance Company。{NOTE_ZH}',
                          'The terms page lists Extended Warranty and names AMEX Assurance Company as the underwriter. It states no limit.',
                          AEA('Extended Warranty')),
    'return-protection': ('return-protection', 'shopping', None, '退货保障', 'Return Protection',
                          f'条款页列出退货保障（Return Protection），称受额外条款、条件和除外责任约束；页面未写明承保方。{NOTE_ZH}',
                          'The terms page lists Return Protection and says it is subject to additional terms, conditions and exclusions. It names no underwriter and states no limit.',
                          ['Return Protection is subject to additional important terms, conditions and exclusions.']),
}
US = 'https://www.americanexpress.com/us/credit-cards/card-application/apply/prospect/terms/'
EN = 'https://www.americanexpress.com/en-us/credit-cards/apply/terms/business/prospect/'
Q = '?key=tncBody&rwdFlag=rwd'
THREE = ['rental', 'purchase-protection', 'extended-warranty']
FOUR = ['lost-luggage'] + THREE
# pid -> (source title, url, keys read on that page). Keys not listed were not on the page text and are not recorded.
CARDS = {
    'amex-us-us-business-platinum-card': ('Amex · Business Platinum 官方申请条款页（保障条款）', EN + 'business-platinum-charge-card/45094-9-0' + Q,
                                          ['trip-cancel', 'trip-delay', 'lost-luggage', 'purchase-protection', 'extended-warranty']),
    'amex-us-us-business-gold-card': ('Amex · Business Gold 官方申请条款页（保障条款）', US + 'businessgold-card/57460-9-0', ['trip-delay'] + FOUR),
    'amex-us-us-blue-business-plus-credit-card': ('Amex · Blue Business Plus 官方申请条款页（保障条款）', US + 'bluebusinessplus-credit-card/45094-9-0', THREE),
    'amex-us-us-blue-business-cash-card': ('Amex · Blue Business Cash 官方申请条款页（保障条款）', EN + 'bluebusinesscash-credit-card/65147-9-0' + Q, THREE),
    'amex-us-us-business-green-rewards-card': ('Amex · Business Green Rewards 官方申请条款页（保障条款）', EN + 'business-green-rewards-charge-card/42732-9-0' + Q, FOUR),
    'amex-us-us-graphite-business-cash-unlimited-card': ('Amex · Graphite Business Cash Unlimited 官方申请条款页（保障条款）', EN + 'graphite-business-card/42732-9-0' + Q,
                                                         THREE + ['return-protection']),
    'amex-us-us-hilton-honors-business-card': ('Amex · Hilton Honors Business 官方申请条款页（保障条款）', US + 'hilton-honors-american-express-business-credit-card/45094-9-0', FOUR),
    'amex-us-us-marriott-bonvoy-business-card': ('Amex · Marriott Bonvoy Business 官方申请条款页（保障条款）', EN + 'marriott-bonvoy-business-american-express-card/42732-9-0' + Q, FOUR),
}
made = 0
for pid, (title, url, keys) in CARDS.items():
    sid = f'card-{pid}-protection-terms'
    if any(s['id'] == sid for s in sources):
        raise SystemExit(f'already applied: {sid}')
    sources.append({'id': sid, 'url': url, 'title': title, 'checkedAt': CHECKED, 'authority': 'official'})
    market = next(r['market'] for r in rules if r['id'] == f'rule.{pid}.fee-primary')
    for key in keys:
        ctype, scenario, basis, zh_title, en_title, zh, en, quotes = SPECS[key]
        id = f'rule.{pid}.{key}'
        if any(r['id'] == id for r in rules):
            raise SystemExit(f'already applied: {id}')
        rules.append({
            'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None,
            'status': 'published', 'kind': 'benefit', 'productIds': [pid], 'market': market, 'category': 'protection',
            'scenarioIds': [scenario], 'programmeIds': [],
            'content': {'title': zh_title, 'summary': txt(zh, en), 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
            'original': {'lang': 'en-US', 'title': en_title, 'summary': en, 'howToUse': [HOW_EN],
                         'quotes': [{'sourceId': sid, 'text': q} for q in quotes]},
            'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                      'coverage': {'type': ctype, 'basis': basis, 'requiresCardPayment': None, 'exclusions': []}},
            'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
            'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
            'evidence': {'sourceIds': [sid], 'checkedAt': CHECKED, 'verification': 'official-summary',
                         'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
            'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
            'personalState': 'not-in-public-knowledge',
        })
        made += 1
    manifest['protectionChecks'].pop(pid, None)
manifest['protectionChecks']['amex-us-us-green-card'] = {'outcome': 'not-readable-signed-out', 'checked': CHECKED, 'ref': '#447'}
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.amex-business-terms-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
