#!/usr/bin/env python3
"""Record the protections the Citi US cards added after #343 name on public product pages (#728), checked 2026-12-02.

Runs once and offline. Source: a signed-out WebFetch of each issuer product page on 2026-12-02 (the URLs already in
sources.json). Quotes are fragments as WebFetch returned them, not checked against a saved copy; no Guide to Benefits was
read, so every rule stays `official-summary`. Pages state names and no limits, so `amount` is null.
Found: Citi / AAdvantage Globe: trip cancellation, trip delay, lost luggage, rental (MasterRental), extended warranty,
  purchase protection.  Costco Anywhere Visa and Costco Anywhere Visa Business: purchase protection, rental, roadside.
  Costco Business also names Worldwide Travel Accident Insurance (needs #323, no rule).
No protection coverage named (only ID theft monitoring, fraud alerts, $0 liability, Quick Lock or nothing): Citi Strata,
  AAdvantage Business, MileUp, Diamond Preferred, Simplicity, AT&T Points Plus; Capital One VentureOne, VentureOne for Good
  Credit, QuicksilverOne, Quicksilver for Good Credit, Savor for Good Credit, Platinum.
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

CHECKED, REVIEW_AFTER = '2026-12-02', '2027-03-02'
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


NOTE_ZH = '官网产品页仅列出名称，金额上限、除外责任和理赔条件须查完整保障指南。'
HOW_ZH = '该条目仅为官网产品页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official product page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
# key -> (coverage type, scenario, basis, zh title, en title, zh, en, quotes)
T = {
 'trip-cancellation': ('trip-cancellation', 'travel', None, '行程取消与中断保障', 'Trip Cancellation and Interruption',
   f'产品页列出行程取消与中断（Trip Cancellation / Interruption）保障。{NOTE_ZH}', 'The product page lists trip cancellation and trip interruption protection. It names the benefit without limits or conditions.'),
 'trip-delay': ('trip-delay', 'travel', None, '旅行延误保障', 'Trip Delay',
   f'产品页列出旅行延误（Trip Delay）保障。{NOTE_ZH}', 'The product page lists trip delay protection. It names the benefit without limits or conditions.'),
 'lost-luggage': ('lost-luggage', 'travel', None, '行李遗失或损坏保障', 'Lost or Damaged Luggage',
   f'产品页列出行李遗失或损坏（Lost / Damaged Luggage）保障。{NOTE_ZH}', 'The product page lists lost or damaged luggage protection. It names the benefit without limits or conditions.'),
 'rental': ('rental-car', 'ground-transport', None, '租车保险', 'Car Rental Coverage',
   f'产品页列出租车保险；页面未写明属于主要还是次要保障。{NOTE_ZH}', 'The product page lists car rental coverage. It does not say whether the coverage is primary or secondary.'),
 'extended-warranty': ('extended-warranty', 'shopping', None, '延长保修', 'Extended Warranty',
   f'产品页称符合资格的商品用该卡购买可获额外保修。{NOTE_ZH}', 'The product page says eligible items bought with the card get additional warranty protection. It states no limit.'),
 'purchase-protection': ('purchase-protection', 'shopping', None, '购物保障', 'Purchase Assurance Plus',
   f'产品页列出 Purchase Assurance Plus 购物保障名称。{NOTE_ZH}', 'The product page names Purchase Assurance Plus. It states no limit or conditions.'),
 'roadside': ('roadside', 'ground-transport', None, '道路救援', 'Roadside assistance dispatch',
   f'产品页列出道路救援派遣服务（Roadside assistance dispatch），费用由持卡人承担。{NOTE_ZH}', 'The product page lists a roadside assistance dispatch service for car trouble, with the cardholder paying for services used.'),
}
Q = {
 ('globe', 'trip-cancellation'): ['Enhanced Trip Cancellation Interruption', 'Common Carrier Trip Cancellation and Trip Interruption'],
 ('globe', 'trip-delay'): ['Trip Delay'],
 ('globe', 'lost-luggage'): ['Lost or Damaged Luggage'],
 ('globe', 'rental'): ['MasterRental® Coverage (Car Rental)'],
 ('globe', 'extended-warranty'): ['Extended Warranty'],
 ('globe', 'purchase-protection'): ['Purchase Assurance Plus'],
 ('costco', 'purchase-protection'): ['Damage & Theft Purchase Protection'],
 ('costco', 'rental'): ['Worldwide Car Rental Insurance'],
 ('costco', 'roadside'): ['Roadside assistance dispatch service'],
 ('costco-business', 'purchase-protection'): ['Damage & Theft Purchase Protection'],
 ('costco-business', 'rental'): ['Worldwide Car Rental Insurance'],
 ('costco-business', 'roadside'): ['Roadside assistance dispatch service'],
}
PRODUCT = {'globe': 'citi-us-citi-aadvantage-globe-card', 'costco': 'citi-us-costco-anywhere-visa-card-by-citi',
           'costco-business': 'citi-us-costco-anywhere-visa-business-card-by-citi'}
done = set()
for s in sources:
    for pid in PRODUCT.values():
        if s['id'] == 'card-' + pid:
            s['checkedAt'] = CHECKED
made = 0
for (card, key), quotes in Q.items():
    pid = PRODUCT[card]
    source = 'card-' + pid
    ctype, scenario, basis, zh_title, en_title, zh, en = T[key]
    if key == 'purchase-protection' and card != 'globe':
        zh_title, en_title = '损坏与失窃购物保障', 'Damage & Theft Purchase Protection'
        zh = f'产品页列出损坏与失窃购物保障（Damage & Theft Purchase Protection）名称。{NOTE_ZH}'
        en = 'The product page lists Damage & Theft Purchase Protection. It names the benefit without conditions.'
    id = f'rule.{pid}.protection-{key}'  # the cards already hold membership-category rules named .purchase-protection / .car-rental
    if any(r['id'] == id for r in rules):
        raise SystemExit(f'already applied: {id}')
    market = next(r['market'] for r in rules if pid in r.get('productIds', []))
    rules.append({
        'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None,
        'status': 'published', 'kind': 'benefit', 'productIds': [pid], 'market': market, 'category': 'protection',
        'scenarioIds': [scenario], 'programmeIds': [],
        'content': {'title': zh_title, 'summary': txt(zh, en), 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
        'original': {'lang': 'en-US', 'title': en_title, 'summary': en, 'howToUse': [HOW_EN],
                     'quotes': [{'sourceId': source, 'text': q} for q in quotes]},
        'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                  'coverage': {'type': ctype, 'basis': basis, 'requiresCardPayment': None, 'exclusions': []}},
        'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
        'evidence': {'sourceIds': [source], 'checkedAt': CHECKED, 'verification': 'official-summary',
                     'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    })
    made += 1
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.citi-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
