#!/usr/bin/env python3
"""Record protections for Wells Fargo One Key / Choice Privileges and three Barclays cards (#930), checked 2026-12-06.

Runs once and offline. Source: signed-out WebFetch on 2026-12-06 of the issuer's public pages. Quotes are fragments as
WebFetch returned them, not checked against a saved copy, so every rule stays `official-summary`.
Wells Fargo public Guides to Benefits (linked from the credit card documents page):
  One Key (documents/one-key-benefits/, written for the One Key World Elite Mastercard): auto rental collision damage waiver,
    primary in the United States except New York residents, card payment required -> recorded. Cellular telephone
    protection and common carrier travel accident insurance need #323; Mastercard ID Theft Protection is a monitoring
    service; none of those has a coverage type, so none is recorded.
  Choice Privileges and Choice Privileges Select (documents/choice-benefits/, choice-select-benefits/): the guides name only
    cellular telephone protection (needs #323) and ID Theft Protection -> no rule; NO_PROTECTION_RECORD re-dated.
Barclays application pages:
  Princess Cruises: trip cancellation and interruption, baggage delay, auto rental collision damage waiver (basis not
    stated). Travel accident insurance and travel emergency services are not recorded (#323 / no matching type).
  Holland America Line, Priceline VIP: page names only $0 fraud liability -> no rule.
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


NOTE_ZH = '官网产品页仅列出名称，金额上限、除外责任和理赔条件须查完整保障指南。'
HOW_ZH = '该条目仅为官网摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'

WF = 'wells-fargo-us-one-key-card'
WF_SRC = 'ftf-wells-fargo-us-one-key-benefits'
WF_URL = 'https://www.wellsfargo.com/credit-cards/documents/one-key-benefits/'
if not any(s['id'] == WF_SRC for s in sources):
    sources.append({'id': WF_SRC, 'url': WF_URL, 'title': 'Wells Fargo · One Key Mastercard 保障指南（Guide to Benefits）',
                    'checkedAt': CHECKED, 'authority': 'official'})
PR = 'barclays-us-princess-cruises-rewards-visa-card'
PR_SRC = 'card-' + PR
for s in sources:
    if s['id'] == PR_SRC:
        s['checkedAt'] = CHECKED

TRIP_Q = ['Trip Cancellation and Trip Interruption coverage']
# (pid, source, key, type, basis, requiresCardPayment, scenario, zh_title, en_title, zh, en, quotes, basisScope)
SPECS = [
 (WF, WF_SRC, 'rental', 'rental-car', 'primary', True, 'ground-transport', '租车保险', 'Auto Rental Collision Damage Waiver',
  '保障指南列出租车碰撞损失险（Auto Rental Collision Damage Waiver）：在美国为主要保障（primary），纽约州居民除外；须用该卡支付全部租车费用并拒绝租车公司的碰撞险；美国境内最长连续租期 31 天。该指南按 One Key World Elite Mastercard 编写。',
  'The Guide to Benefits lists the Auto Rental Collision Damage Waiver: primary in the United States except for New York residents, the whole rental must be paid with the card and the rental company\'s collision insurance declined, up to 31 consecutive days in the United States. The guide is written for the One Key World Elite Mastercard.',
  ['Auto Rental Collision Damage Waiver',
   'In the United States, the coverage provided by this benefit is primary (except for New York Residents).',
   'You must pay for all of the cost to rent the car with Your Covered Card',
   "You must decline the rental company's collision loss/damage insurance."],
  'In the United States, the coverage provided by this benefit is primary (except for New York Residents).'),
 (PR, PR_SRC, 'trip-cancellation', 'trip-cancellation', None, None, 'travel', '行程取消与中断保障', 'Trip Cancellation and Interruption',
  f'产品页列出行程取消与中断（Trip Cancellation and Trip Interruption）保障。{NOTE_ZH}',
  'The product page lists trip cancellation and trip interruption coverage. It names the benefit without limits or conditions.', TRIP_Q, None),
 (PR, PR_SRC, 'baggage-delay', 'baggage-delay', None, None, 'travel', '行李延误保障', 'Baggage Delay',
  f'产品页列出行李延误赔偿（Baggage Delay Reimbursement）。{NOTE_ZH}',
  'The product page lists baggage delay reimbursement. It names the benefit without limits or conditions.', ['Baggage Delay Reimbursement'], None),
 (PR, PR_SRC, 'rental', 'rental-car', None, None, 'ground-transport', '租车保险', 'Auto Rental Collision Damage Waiver',
  f'产品页列出租车碰撞损失险（Auto Rental Collision Damage Waiver）；页面未写明属于主要还是次要保障。{NOTE_ZH}',
  'The product page lists the Auto Rental Collision Damage Waiver. It does not say whether the coverage is primary or secondary.',
  ['Auto Rental Collision Damage Waiver'], None),
]
made = 0
for pid, source, key, ctype, basis, pay, scenario, zh_title, en_title, zh, en, quotes, scope in SPECS:
    id = f'rule.{pid}.protection-{key}'
    if any(r['id'] == id for r in rules):
        raise SystemExit(f'already applied: {id}')
    market = next(r['market'] for r in rules if pid in r.get('productIds', []))
    cov = {'type': ctype, 'basis': basis, 'requiresCardPayment': pay, 'exclusions': []}
    if scope:
        cov['basisScope'] = scope
    rules.append({
        'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None,
        'status': 'published', 'kind': 'benefit', 'productIds': [pid], 'market': market, 'category': 'protection',
        'scenarioIds': [scenario], 'programmeIds': [],
        'content': {'title': zh_title, 'summary': txt(zh, en), 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
        'original': {'lang': 'en-US', 'title': en_title, 'summary': en, 'howToUse': [HOW_EN],
                     'quotes': [{'sourceId': source, 'text': q} for q in quotes]},
        'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None, 'coverage': cov},
        'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
        'evidence': {'sourceIds': [source], 'checkedAt': CHECKED, 'verification': 'official-summary',
                     'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    })
    made += 1
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.wf-barclays-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
