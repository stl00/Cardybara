#!/usr/bin/env python3
"""Record the protections the BofA cards added after #344 name on public product pages (#729), checked 2026-12-02.

Runs once and offline. Source: a signed-out WebFetch of each issuer product page on 2026-12-02 (the URLs already in
sources.json). Quotes are fragments as WebFetch returned them, not checked against a saved copy; no Guide to Benefits was
read, so every rule stays `official-summary`. Pages state names and no limits, so `amount` is null.
Found: Premium Rewards: trip cancellation, trip delay, baggage delay, lost luggage, emergency evacuation, rental
  (Auto Rental Collision Damage Waiver), purchase protection (Purchase Security), return protection, extended warranty
  (Warranty Manager Service), roadside.  Premium Rewards Elite: trip cancellation, trip delay, baggage delay, lost luggage,
  roadside, emergency evacuation.  Business Advantage Unlimited / Customized / Travel Rewards: rental ("auto rental
  coverage"), purchase protection, extended warranty. Their travel accident insurance needs #323 (no rule); "lost luggage
  assistance" is assistance, not reimbursement, so it is not recorded.
No protection coverage named (only $0 liability / fraud, overdraft or nothing): BofA Travel Rewards, Air France KLM Visa
  Signature, BankAmericard; Discover it Miles, it Chrome, it Balance Transfer; U.S. Bank Smartly, Triple Cash Rewards
  Business, Business Essentials, Business Essentials Plus.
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


NOTE_ZH ='''官网产品页仅列出名称，金额上限、除外责任和理赔条件须查完整保障指南。'''
HOW_ZH = '该条目仅为官网产品页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official product page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
def mk(ctype, scenario, zt, et, zl, el):
    return (ctype, scenario, None, zt, et, f'产品页列出{zl}。{NOTE_ZH}', f'The product page lists {el}. It names the benefit without limits or conditions.')
T = {
 'trip-cancellation': mk('trip-cancellation', 'travel', '行程取消与中断保障', 'Trip Cancellation and Interruption', '行程取消与中断（cancellations and interruptions）保障', 'trip cancellations and interruptions'),
 'trip-delay': mk('trip-delay', 'travel', '旅行延误保障', 'Trip Delay', '旅行延误（trip delays）保障', 'trip delays'),
 'baggage-delay': mk('baggage-delay', 'travel', '行李延误保障', 'Baggage Delay', '行李延误（baggage delay）保障', 'baggage delay'),
 'lost-luggage': mk('lost-luggage', 'travel', '行李遗失保障', 'Lost Luggage', '行李遗失（lost luggage）保障', 'lost luggage'),
 'emergency-evacuation': mk('emergency-evacuation', 'travel', '紧急撤离与转运', 'Emergency Evacuation and Transportation', '紧急撤离与转运（emergency evacuation and transportation）', 'emergency evacuation and transportation'),
 'roadside': mk('roadside', 'ground-transport', '道路救援', 'Roadside Assistance', '道路救援（roadside assistance）', 'roadside assistance'),
 'rental': ('rental-car', 'ground-transport', None, '租车保险', 'Auto Rental Coverage',
   f'产品页列出租车保险；页面未写明属于主要还是次要保障。{NOTE_ZH}', 'The product page lists auto rental coverage. It does not say whether the coverage is primary or secondary.'),
 'purchase-protection': mk('purchase-protection', 'shopping', '购物保障', 'Purchase Protection', '购物保障（purchase protection）', 'purchase protection'),
 'return-protection': mk('return-protection', 'shopping', '退货保障', 'Return Protection', '退货保障（Return Protection）', 'Return Protection'),
 'extended-warranty': mk('extended-warranty', 'shopping', '延长保修', 'Extended Warranty', '延长保修（extended warranty / Warranty Manager Service）', 'extended warranty coverage'),
}
TRAVEL = 'Travel Insurance protections to assist with trip delays, cancellations and interruptions,'
BIZ = {
 'rental': ['Travel services include auto rental coverage'],
 'purchase-protection': ['Additional protection covers certain purchases against loss, damage, theft or fire'],
 'extended-warranty': ['provides extended warranty coverage.'],
}
Q = {}
for k, v in {
 'trip-cancellation': [TRAVEL], 'trip-delay': [TRAVEL],
 'baggage-delay': ['baggage delays, lost luggage and emergency evacuation and transportation.'],
 'lost-luggage': ['baggage delays, lost luggage and emergency evacuation and transportation.'],
 'emergency-evacuation': ['baggage delays, lost luggage and emergency evacuation and transportation.'],
 'rental': ['plus added protection with Auto Rental Collision Damage Waiver.'],
 'purchase-protection': ['Return Protection and Purchase Security.'],
 'return-protection': ['Return Protection and Purchase Security.'],
 'extended-warranty': ['Warranty Manager Service,', "extend the manufacturers' warranty."],
 'roadside': ['Feel safer on the road with our 24/7 Roadside Dispatch Program,'],
}.items():
    Q[('premium', k)] = v
for k, v in {
 'trip-cancellation': [TRAVEL + ' baggage delay,'], 'trip-delay': [TRAVEL + ' baggage delay,'],
 'baggage-delay': [TRAVEL + ' baggage delay,'],
 'lost-luggage': ['lost luggage reimbursement, roadside assistance, and emergency evacuation and transportation.'],
 'roadside': ['lost luggage reimbursement, roadside assistance, and emergency evacuation and transportation.'],
 'emergency-evacuation': ['lost luggage reimbursement, roadside assistance, and emergency evacuation and transportation.'],
}.items():
    Q[('elite', k)] = v
for card in ('unlimited', 'customized', 'travel'):
    for k, v in BIZ.items():
        Q[(card, k)] = v
# card -> (product id, source id)
PRODUCT = {
 'premium': ('boa-us-bank-of-america-premium-rewards-credit-card', 'ftf-boa-us-bank-of-america-premium-rewards-credit-card-b'),
 'elite': ('boa-us-bank-of-america-premium-rewards-elite-credit-card', 'card-boa-us-bank-of-america-premium-rewards-elite-credit-card'),
 'unlimited': ('boa-us-business-advantage-unlimited-cash-rewards-mastercard', 'card-boa-us-business-advantage-unlimited-cash-rewards-mastercard'),
 'customized': ('boa-us-business-advantage-customized-cash-rewards-mastercard', 'card-boa-us-business-advantage-customized-cash-rewards-mastercard'),
 'travel': ('boa-us-business-advantage-travel-rewards-world-mastercard', 'card-boa-us-business-advantage-travel-rewards-world-mastercard'),
}
done = set()
for s in sources:
    if s['id'] in {sid for _, sid in PRODUCT.values()}:
        s['checkedAt'] = CHECKED
made = 0
for (card, key), quotes in Q.items():
    pid, source = PRODUCT[card]
    ctype, scenario, basis, zh_title, en_title, zh, en = T[key]
    id = f'rule.{pid}.protection-{key}'  # some cards already hold membership-category rules named .purchase-protection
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
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.bofa-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
