#!/usr/bin/env python3
"""Record the protections the Chase IHG One Rewards Premier Select product page names (#981), checked 2026-12-07.

Runs once and offline. Source: signed-out WebFetch on 2026-12-07 of the issuer product page (a new dated source
entry for the same URL). Quotes are fragments as WebFetch returned them, not checked against a saved copy, so every rule stays
`official-summary`. The "Travel & purchase coverage" section names four benefits: baggage delay, lost luggage, purchase
protection, trip cancellation and interruption. Its footnote says they are available when you use the card, and gives
lower New York limits for lost luggage and purchase
protection. The footnote does not say a trip or item must be charged to the card, so `requiresCardPayment` stays null.

The page links a Guide to Benefits (BGC11364, effective 10/01/24). It is headed for World and World Elite Mastercard
and does not name this card; it also has auto rental, extended warranty, roadside and travel accident sections the
product page does not name. No rule is recorded from it. Nothing is copied from a sibling card.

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


HOW_ZH = '该条目仅为官网产品页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official product page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
PID = 'chase-us-ihg-one-rewards-premier-select-credit-card'
SRC = 'protection-' + PID
PAY = 'These benefits are available when you use your card.'
# key (= coverage type), scenario, zh title, en title, zh summary, en summary, quote
RULES = [
    ('baggage-delay', 'travel', '行李延误保险', 'Baggage Delay Insurance',
     '产品页写明：行李延误超过6小时，报销必需品开支，每天最高100美元，最多3天；须使用本卡才享有。',
     'The product page states up to $100 a day for up to 3 days for essential purchases when baggage is delayed over 6 hours, available when you use the card.',
     'Reimburses you up to $100 a day for up to 3 days for essential purchases.'),
    ('lost-luggage', 'travel', '行李遗失赔偿', 'Lost Luggage Reimbursement',
     '产品页写明：承保行程中托运或随身行李遗失、损坏或被盗，每位承保旅客最高3,000美元；纽约居民为每件行李最高2,000美元、每次行程全部承保旅客合计最高10,000美元；须使用本卡才享有。',
     'The product page states up to $3,000 per covered traveler for checked or carry-on baggage lost, damaged or stolen on a covered trip; New York residents are limited to $2,000 per bag and $10,000 per trip for all covered travelers. Available when you use the card.',
     'Provides reimbursement up to $3,000 per covered traveler'),
    ('purchase-protection', 'shopping', '购物保障', 'Purchase Protection',
     '产品页写明：符合条件的新购物品自购买日起120天内（纽约居民90天）损坏或被盗可获保障，每件最高500美元；须使用本卡才享有。',
     'The product page states that eligible new purchases are covered against damage or theft for 120 days from purchase (90 days for New York residents), up to $500 per item. Available when you use the card.',
     'Covers your eligible new purchases for 120 days from the date of purchase'),
    ('trip-cancellation', 'travel', '行程取消与中断保险', 'Trip Cancellation and Interruption Insurance',
     '产品页写明：行程因疾病、恶劣天气等承保原因取消或缩短时，预付且不可退款的旅行费用每位承保旅客最高报销5,000美元、每次行程最高10,000美元；须使用本卡才享有。',
     'The product page states up to $5,000 per covered traveler and $10,000 per trip for pre-paid, non-refundable travel expenses when a trip is canceled or cut short by sickness, severe weather or other covered situations. Available when you use the card.',
     'you can be reimbursed up to $5,000 per covered traveler and $10,000 per trip'),
]
# The card's shared source keeps its date: the free-night rules were checked against that read, not this one.
page = next(s for s in sources if s['id'] == 'card-' + PID)
sources.append({**page, 'id': SRC, 'checkedAt': CHECKED})
market = next(r['market'] for r in rules if PID in r.get('productIds', []))
for ctype, scenario, zh_title, en_title, zh, en, quote in RULES:
    id = f'rule.{PID}.protection-{ctype}'
    if any(r['id'] == id for r in rules):
        raise SystemExit(f'already applied: {id}')
    txt(zh_title, en_title)
    rules.append({
        'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None,
        'status': 'published', 'kind': 'benefit', 'productIds': [PID], 'market': market, 'category': 'protection',
        'scenarioIds': [scenario], 'programmeIds': [],
        'content': {'title': zh_title, 'summary': txt(zh, en), 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
        'original': {'lang': 'en-US', 'title': en_title, 'summary': en, 'howToUse': [HOW_EN],
                     'quotes': [{'sourceId': SRC, 'text': q} for q in (quote, PAY)]},
        'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                  'coverage': {'type': ctype, 'basis': None, 'requiresCardPayment': None, 'exclusions': []}},
        'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
        'evidence': {'sourceIds': [SRC], 'checkedAt': CHECKED, 'verification': 'official-summary',
                     'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    })
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.chase-ihg-select-protections-1'
manifest['asOf'] = CHECKED
del manifest['protectionChecks'][PID]
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', len(RULES))
