#!/usr/bin/env python3
"""Record the re-read of the eight Chase US product pages that were not readable signed out (#1020), checked 2026-12-07.

Runs once and offline. Source: signed-out WebFetch on 2026-12-07 of each card's own product page on
creditcards.chase.com. Only protections that page names are recorded; nothing is copied from a sibling card, and no
Guide to Benefits was used. Quotes are fragments as WebFetch returned them, not checked against a saved copy, so every
rule stays `official-summary`.

The pages' footnote says the benefits are available when you use the card. That does not say a trip or item must be
charged to it, so `requiresCardPayment` stays null except for auto rental, where the page says to charge the entire
rental to the card.

Five pages named protections: United Explorer, United Quest, IHG One Rewards Premier, Prime Visa, Iberia. Prime Visa's
travel accident insurance has no coverage type yet (#323), and its travel and emergency assistance and zero liability
items are not coverage types, so none of the three is recorded; Quest's concierge is a service, not a protection.

IHG One Rewards Business, Amazon Visa and Disney Inspire returned only a heading with no coverage text (also when read
from later offsets), so they stay `not-readable-signed-out` with the new date.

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
USE_ZH, USE_EN = '须使用本卡才享有。', ' Available when you use the card.'
USE_Q = 'These benefits are available when you use your card.'

# coverage type -> (rule key, scenario, zh title, en title)
TYPES = {
    'trip-cancellation': ('trip-cancel', 'travel', '旅行取消／中断保障', 'Trip Cancellation and Interruption Insurance'),
    'trip-delay': ('trip-delay', 'travel', '旅行延误保障', 'Trip Delay Reimbursement'),
    'baggage-delay': ('baggage-delay', 'travel', '行李延误保障', 'Baggage Delay Insurance'),
    'lost-luggage': ('lost-luggage', 'travel', '行李遗失赔偿', 'Lost Luggage Reimbursement'),
    'purchase-protection': ('purchase', 'shopping', '购物保护', 'Purchase Protection'),
    'extended-warranty': ('warranty', 'shopping', '延长保修', 'Extended Warranty'),
    'rental-car': ('rental', 'ground-transport', '租车损坏保障', 'Auto Rental Coverage'),
    'roadside': ('roadside', 'ground-transport', '道路救援', 'Roadside Assistance'),
}
NO_BASIS = {'basis': None, 'requiresCardPayment': None, 'exclusions': []}

# Wording several of these pages share. Each tuple is (zh, en, quotes).
BAGGAGE = ('行李延误超过6小时，报销必需品开支，每天最高100美元，最多3天。',
           'Reimburses essential purchases when baggage is delayed over 6 hours, up to $100 a day for up to 3 days.',
           ['Reimburses you up to $100 a day for up to 3 days'])
LUGGAGE = ('承保行程中托运或随身行李遗失、损坏或被盗，每位承保旅客最高3,000美元；纽约居民另限每件行李2,000美元、每次行程全部承保旅客合计10,000美元。',
           'Up to $3,000 per covered traveler for checked or carry-on baggage lost, damaged or stolen on a covered trip; New York residents are also limited to $2,000 per bag and $10,000 per trip for all covered travelers.',
           ['Provides reimbursement up to $3,000 per covered traveler', '$2,000 per bag and $10,000 for all covered travelers per trip.'])
WARRANTY = ('在制造商美国保修期的基础上再延长一年；适用于三年以内的合资格保修，自购买日起最长四年。',
            "Extends the manufacturer's U.S. warranty by an additional year, on eligible warranties of three years or less, up to four years from the date of purchase.",
            ['on eligible warranties of three years or less, up to four years from the date of purchase'])
TRIP_DELAY = ('公共承运人行程延误超过12小时或需要过夜时，报销未获补偿的餐饮、住宿等费用，每位承保旅客最高500美元。',
              'Covers unreimbursed expenses such as meals and lodging when common carrier travel is delayed more than 12 hours or requires an overnight stay, up to $500 per covered traveler.',
              ['up to $500 per covered traveler'])


def purchase(limit, ny, quotes):
    zh = f'符合条件的新购物品自购买日起120天内损坏或被盗可获保障，每件最高{limit}美元。' + ('纽约居民的保障期为90天。' if ny else '')
    en = f'Covers eligible new purchases against damage or theft for 120 days from the date of purchase, up to ${limit} per item.' + (' For New York residents the period is 90 days.' if ny else '')
    return (zh, en, quotes + (['coverage period is 90 days from the date of purchase'] if ny else []))


# United Explorer and United Quest state the same rental terms.
UNITED_RENTAL = (
    '拒绝租车公司的碰撞险并用本卡支付全部租金时提供主要保障，被盗和碰撞损失最高赔付60,000美元，适用于多数 MSRP 不超过125,000美元的租赁车辆；纽约居民在美国境内为个人汽车保险的次要保障。',
    "Primary coverage when you decline the rental company's collision insurance and charge the entire rental to the card, reimbursing theft and collision damage up to $60,000 on most rental vehicles with an MSRP of $125,000 or less; for New York residents inside the United States it is secondary to personal automobile insurance.",
    ["Decline the rental company's collision insurance and charge the entire rental cost to your card.",
     'Coverage is primary and provides reimbursement up to $60,000 for theft and collision damage for most rental vehicles',
     'inside the United States coverage is secondary to your personal automobile insurance.'],
    {'basis': 'primary', 'requiresCardPayment': True, 'exclusions': ['inside the United States coverage is secondary to your personal automobile insurance']})

CARDS = {  # product id suffix -> {coverage type: (zh, en, quotes[, coverage terms])}
    'united-explorer-card': {
        'trip-cancellation': (
            '行程因疾病、恶劣天气等承保情形取消或缩短时，预付且不可退款的客运票款每位承保旅客最高报销1,500美元、每次行程最高6,000美元。',
            'Up to $1,500 per covered traveler and $6,000 per trip for prepaid, non-refundable passenger fares when a trip is canceled or cut short by sickness, severe weather or other covered situations.',
            ['canceled or cut short by sickness, severe weather or other covered situations',
             'You can be reimbursed up to $1,500 per covered traveler and $6,000 per trip']),
        'trip-delay': TRIP_DELAY, 'baggage-delay': BAGGAGE, 'lost-luggage': LUGGAGE,
        'purchase-protection': purchase('10,000', True, ['against damage or theft up to $10,000 per item']),
        'extended-warranty': WARRANTY, 'rental-car': UNITED_RENTAL,
    },
    'united-quest': {
        'trip-cancellation': (
            '行程取消或缩短时，预付且不可退款的客运票款每位承保旅客最高报销1,500美元、每次行程最高6,000美元。',
            'Up to $1,500 per covered traveler and $6,000 per trip for prepaid, non-refundable passenger fares when a trip is canceled or cut short.',
            ['You can be reimbursed up to $1,500 per covered traveler and $6,000 per trip']),
        'trip-delay': TRIP_DELAY, 'baggage-delay': BAGGAGE, 'lost-luggage': LUGGAGE,
        'purchase-protection': purchase('10,000', True, ['up to $10,000 per item']),
        'extended-warranty': WARRANTY, 'rental-car': UNITED_RENTAL,
    },
    'ihg-premier': {
        'trip-cancellation': (
            '行程因疾病、恶劣天气等承保情形取消或缩短时，预付且不可退款的旅行费用（含客票、旅行团和酒店）每位承保旅客最高报销5,000美元、每次行程最高10,000美元。',
            'Up to $5,000 per covered traveler and $10,000 per trip for pre-paid, non-refundable travel expenses, including passenger fares, tours and hotels, when a trip is canceled or cut short by sickness, severe weather or other covered situations.',
            ['canceled or cut short by sickness, severe weather or other covered situations',
             'reimbursed up to $5,000 per covered traveler and $10,000 per trip']),
        'baggage-delay': BAGGAGE, 'lost-luggage': LUGGAGE,
        'purchase-protection': purchase('500', True, ['against damage or theft up to $500 per item.']),
    },
    'prime-visa': {
        'baggage-delay': BAGGAGE, 'lost-luggage': LUGGAGE,
        'purchase-protection': purchase('500', True, ['against damage or theft up to $500 per item.']),
        'extended-warranty': WARRANTY,
        'rental-car': (
            '拒绝租车公司的碰撞险并用本卡支付全部租金时提供租车保障，报销多数租赁车辆的被盗和碰撞损失；在美国境内是个人保险的次要保障。官网产品页没写赔付上限。',
            "Rental car coverage when you decline the rental company's collision insurance and charge the entire rental to the card, reimbursing theft and collision damage on most rental vehicles; in the U.S. it is secondary to personal insurance. The product page states no dollar limit.",
            ["Decline the rental company's collision insurance and charge the entire rental cost to your card.",
             'Coverage provides reimbursement for theft and collision damage for most rental vehicles.',
             'In the U.S., coverage is secondary to your personal insurance.'],
            {'basis': 'secondary', 'basisScope': 'In the U.S.', 'requiresCardPayment': True, 'exclusions': []}),
        'roadside': (
            '遇到道路紧急情况时，致电服务商派遣所需的救援；救援费用在派遣时记入本卡账单。官网产品页没写金额和次数。',
            'Call the service provider to dispatch help in a roadside emergency; the service fees are billed to the card at dispatch. The product page states no amounts or limits.',
            ['If you have a roadside emergency, call the service provider to dispatch the help you need.',
             'Roadside service fees will be billed to your card at time of dispatch.']),
    },
    'iberia-visa-signature-credit-card': {
        'baggage-delay': BAGGAGE, 'lost-luggage': LUGGAGE,
        'purchase-protection': purchase('500', True, ['against damage or theft up to $500 per item.']),
        'extended-warranty': WARRANTY,
    },
}
NOT_READABLE = ['ihg-one-rewards-business-credit-card', 'amazon-visa', 'disney-inspire-visa-card']

made = 0
for suffix, items in CARDS.items():
    pid = f'chase-us-{suffix}'
    source_id = 'protection-' + pid
    # A new dated source for the same URL: earlier rules keep the date of the read they were checked against.
    page = next(s for s in sources if s['id'] in (f'card-{pid}', f'ftf-{pid}-product'))
    title = page['title'] if page['id'].startswith('card-') else page['title'].replace('产品页（链接到该卡费率页）', '官方产品页')
    market = next(r['market'] for r in rules if pid in r.get('productIds', []))
    for ctype, (zh, en, quotes, *coverage) in items.items():
        key, scenario, zh_title, en_title = TYPES[ctype]
        id = f'rule.{pid}.{key}'
        if any(r['id'] == id for r in rules):
            raise SystemExit(f'already applied: {id}')
        zh, en, quotes = zh + USE_ZH, en + USE_EN, quotes + [USE_Q]
        long = [q for q in quotes if len(q.split()) > 22]
        if long:
            raise SystemExit(f'{id}: quote too long: {long}')
        txt(zh_title, en_title)
        rules.append({
            'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None,
            'status': 'published', 'kind': 'benefit', 'productIds': [pid], 'market': market, 'category': 'protection',
            'scenarioIds': [scenario], 'programmeIds': [],
            'content': {'title': zh_title, 'summary': txt(zh, en), 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
            'original': {'lang': 'en-US', 'title': en_title, 'summary': en, 'howToUse': [HOW_EN],
                         'quotes': [{'sourceId': source_id, 'text': q} for q in quotes]},
            'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                      'coverage': {'type': ctype, **(coverage[0] if coverage else NO_BASIS)}},
            'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
            'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
            'evidence': {'sourceIds': [source_id], 'checkedAt': CHECKED, 'verification': 'official-summary',
                         'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
            'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
            'personalState': 'not-in-public-knowledge',
        })
        made += 1
    sources.append({**page, 'id': source_id, 'title': title, 'checkedAt': CHECKED})
    del manifest['protectionChecks'][pid]
for suffix in NOT_READABLE:
    manifest['protectionChecks'][f'chase-us-{suffix}'] = {'outcome': 'not-readable-signed-out', 'checked': CHECKED, 'ref': '#1020'}
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.chase-reread-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
