#!/usr/bin/env python3
"""Record the protections the BofA Atmos Rewards Summit page names (#955), checked 2026-12-06; log the other cards read.

Runs once and offline. Source: signed-out WebFetch on 2026-12-06 of the issuer product pages (URLs already in
sources.json). Quotes are fragments as WebFetch returned them, not checked against a saved copy; no Guide to Benefits was
read (none linked), so every rule stays `official-summary`. The page names benefits without limits, so `amount` is null.
Found: Atmos Rewards Summit Visa Infinite (/alaska-airlines-infinite-credit-card/): trip cancellation, trip delay,
  baggage delay, lost luggage, roadside, emergency evacuation. Its "Visa Infinite Car Rental Benefits" section lists VIP
  amenities and discounts, not insurance, so no rental rule; the $50 Instant Travel Delay Credit is a statement credit.
Page read, names no protection (only $0 Liability Guarantee, fraud monitoring, Balance Connect overdraft service):
  Royal One (/royal-one-credit-card/), Royal One Plus (/royal-one-plus-credit-card/), Susan G. Komen Customized Cash
  Rewards (/susan-komen-credit-card/), Norwegian Cruise Line World Mastercard (/norwegian-cruise-lines-credit-card/).
  manifest protectionChecks entries rewritten to names-none, 2026-12-06, #955.
Not settled, stays never-read (not_run): Chase IHG One Rewards Premier Select: the product page was truncated twice,
  the visible part names only credits and perks, under a "Travel & purchase coverage" heading with no detail.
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

CHECKED, REVIEW_AFTER = '2026-12-06', '2027-03-06'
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
BAG = 'baggage delay, lost luggage reimbursement, roadside assistance, and emergency evacuation and transportation.'
PID = 'boa-us-atmos-rewards-summit-visa-infinite'
SRC = 'ftf-boa-us-atmos-rewards-summit-visa-infinite'
Q = {k: [TRAVEL] for k in ('trip-cancellation', 'trip-delay')}
Q.update({k: [BAG] for k in ('baggage-delay', 'lost-luggage', 'roadside', 'emergency-evacuation')})
for s in sources:
    if s['id'] == SRC:
        s['checkedAt'] = CHECKED
made = 0
for key, quotes in Q.items():
    pid, source = PID, SRC
    ctype, scenario, basis, zh_title, en_title, zh, en = T[key]
    id = f'rule.{pid}.protection-{key}'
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
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.bofa-protections-2'
manifest['asOf'] = CHECKED
for p in ('boa-us-royal-one-visa-signature', 'boa-us-royal-one-plus-visa-signature',
          'boa-us-susan-g-komen-customized-cash-rewards-credit-card', 'boa-us-norwegian-cruise-line-world-mastercard'):
    manifest['protectionChecks'][p] = {'outcome': 'names-none', 'checked': CHECKED, 'ref': '#955'}
del manifest['protectionChecks'][PID]
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
