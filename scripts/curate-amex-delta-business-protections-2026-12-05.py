#!/usr/bin/env python3
"""Record the protections on Amex's public Delta business card benefit pages (part of #447), checked 2026-12-05.

Runs once and offline. Same method as curate-amex-bcp-delta-blue-protections-2026-11-17.py (signed-out WebFetch of a
public americanexpress.com page; no browser, no login, no forms, no third-party summaries), but a different page family:
the public "explore benefits" guide at americanexpress.com/en-us/account/get-started/<card>/explore-benefits (the same
family already cited for the Gold Card). It needs no login and shows no account data. For these three Delta business
cards it returned the protection text; quotes are fragments as WebFetch returned them, not checked against a saved copy,
and the Guide to Benefits was not read, so every rule stays `official-summary`. Limits are in the summary, `amount` stays
null. Cell Phone Protection is on the Platinum and Reserve Business pages but is left to #323.
Still not readable on 2026-12-05, so left unknown: Business Platinum (purchase protection, extended warranty), Business
Gold, Blue Business Plus/Cash, Business Green Rewards, Graphite, Hilton Business, Marriott Business, personal Green. Their
product pages returned a title or an unrendered template only; the get-started pages for guessed slugs (businessplatinum,
businessgold, bluebusinessplus, bluebusinesscash, businessgreen, hiltonbusiness, marriottbusiness, ...) returned
"Parse Error: Header overflow"; get-started/green redirected to global.americanexpress.com (navigation only).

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

CHECKED, REVIEW_AFTER = '2026-12-05', '2027-03-05'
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


NOTE_ZH = '保障摘要；除外责任、地域和理赔条件须查完整保障指南。'
HOW_ZH = '该条目仅为官网福利页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official benefits page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
NHIC = 'Coverage is provided by New Hampshire Insurance Company, an AIG Company.'
RENTAL_EXCL = 'Coverage is not available for vehicles rented in Australia, Italy, and New Zealand.'
SECONDARY = 'This product provides secondary coverage and does not include liability coverage.'
NY = 'For New York State residents, there is a $10,000 aggregate maximum limit for all Covered Persons per Covered Trip.'
EW_EXT = 'the terms of the Original Manufacturer’s Warranty can be extended up to one additional year'
EW_APPLIES = 'Applies to warranties of 5 years or less on Covered Purchases'
BAG_LIMIT = 'up to $1,250 for carry-on Baggage and up to $500 for checked Baggage'
BAG_FARE = 'when you purchase the Entire Fare for a Common Carrier Vehicle ticket'
CDW = 'use your Eligible Card to reserve and pay for the Entire Rental and decline the collision damage waiver (CDW)'


def pp(limit, lost):
    zh_lost = '意外损坏、被盗或遗失' if lost else '意外损坏或被盗'
    en_lost = 'accidentally damaged, stolen or lost' if lost else 'accidentally damaged or stolen'
    zh_limit = '$10,000' if limit == 10000 else '$1,000'
    return ('purchase-protection', 'shopping', None, [], '购物保障', 'Purchase Protection',
            f'用符合资格的卡购买的商品在购买后 90 天内{zh_lost}时可获保障，每件最高 {zh_limit}，每个日历年最高 $50,000。{NOTE_ZH}',
            f'Covered Purchases made on the Eligible Card are covered for up to 90 days from the purchase date when {en_lost}, up to ${limit:,} per Covered Purchase and $50,000 per calendar year.',
            ["when they're accidentally damaged, stolen, or lost" if lost else 'when they are accidentally damaged or stolen',
             f'Up to ${limit:,} per Covered Purchase, up to $50,000 per calendar year.'])


EW = ('extended-warranty', 'shopping', None, [], '延长保修', 'Extended Warranty',
      f'原厂保修 5 年或以下、在美国及其领地购买的商品，原厂保修期最多可延长 1 年。{NOTE_ZH}',
      'The Original Manufacturer’s Warranty can be extended by up to one additional year, for warranties of 5 years or less on Covered Purchases in the United States or its territories or possessions.',
      [EW_EXT, EW_APPLIES])
RENTAL = ('rental-car', 'ground-transport', 'secondary', [RENTAL_EXCL], '租车损坏保障', 'Car Rental Loss and Damage Insurance',
          f'用符合资格的卡预订并支付全部租金、并在租车柜台拒绝 CDW 时，可保障承保地区内租赁车辆的损坏或被盗；属次要保障，不含责任险；澳大利亚、意大利和新西兰租的车不在保障内。{NOTE_ZH}',
          'When you use the Eligible Card to reserve and pay for the entire rental and decline the collision damage waiver, it covers damage to or theft of a rental vehicle in a covered territory. It is secondary coverage and does not include liability. Vehicles rented in Australia, Italy and New Zealand are not covered.',
          [CDW, SECONDARY, RENTAL_EXCL])
BAGGAGE = ('lost-luggage', 'travel', None, [], '行李遗失赔偿', 'Baggage Insurance Plan',
           f'用符合资格的卡支付全部公共交通车票后，随身或托运行李遗失、损坏或被盗可获赔，随身行李最高 $1,250、托运行李最高 $500，在承运人赔付之外补充；纽约州居民每次旅行全体受保人合计上限 $10,000。{NOTE_ZH}',
           'When the entire fare of a common carrier ticket is bought on the Eligible Card, lost, damaged or stolen baggage is covered up to $1,250 for carry-on and $500 for checked baggage, in excess of what the carrier provides. For New York State residents there is a $10,000 aggregate limit for all covered persons per trip.',
           [BAG_FARE, BAG_LIMIT, NY])
TRIP_DELAY_PLAT = ('trip-delay', 'travel', None, [], '旅行延误保障', 'Trip Delay Insurance',
                   f'往返行程全额用符合资格的卡支付、因承保原因延误超过 12 小时时，可报销同一张卡支付的部分额外费用，每次旅行最高 $300，每张卡每连续 12 个月最多 2 次理赔；承保方为 New Hampshire Insurance Company（AIG 旗下）。{NOTE_ZH}',
                   'When a round-trip is paid for entirely with the Eligible Card and a covered reason delays the trip more than 12 hours, it can reimburse certain additional expenses bought on the same card, up to $300 per trip, with at most 2 claims per Eligible Card per 12 consecutive months. Underwritten by New Hampshire Insurance Company, an AIG Company.',
                   ['a covered reason delays your trip more than 12 hours',
                    'up to $300 per trip, maximum 2 claims per Eligible Card per 12 consecutive month period', NHIC])
TRIP_DELAY_RES = ('trip-delay', 'travel', None, [], '旅行延误保障', 'Trip Delay Insurance',
                  f'往返行程全额用符合资格的卡支付、因承保原因延误超过 6 小时时，可报销同一张卡支付的部分额外费用，每次旅行最高 $500，每个账户每连续 12 个月最多 2 次理赔；承保方为 New Hampshire Insurance Company（AIG 旗下）。{NOTE_ZH}',
                  'When a round-trip is paid for entirely with the Eligible Card and a covered reason delays the trip more than 6 hours, it can reimburse certain additional expenses bought on the same card, up to $500 per trip, with at most 2 claims per eligible account per 12 consecutive months. Underwritten by New Hampshire Insurance Company, an AIG Company.',
                  ['a covered reason delays your trip more than 6 hours',
                   'up to $500 per trip, maximum 2 claims per eligible account per 12 consecutive month period', NHIC])
TRIP_CANCEL_RES = ('trip-cancellation', 'travel', None, [], '行程取消与中断保障', 'Trip Cancellation and Interruption Insurance',
                   f'往返行程全额用符合资格的卡支付、因承保原因取消或中断时，可报销不可退还的费用，每次旅行最高 $10,000，每张卡每连续 12 个月最高 $20,000；承保方为 New Hampshire Insurance Company（AIG 旗下）。{NOTE_ZH}',
                   'When a round-trip paid for entirely with the Eligible Card is cancelled or interrupted for a covered reason, it can reimburse non-refundable expenses, up to $10,000 per trip and $20,000 per Eligible Card per 12 consecutive months. Underwritten by New Hampshire Insurance Company, an AIG Company.',
                   ['Trip Cancellation and Interruption Insurance can help reimburse your non-refundable expenses',
                    'up to $10,000 per trip and up to $20,000 per Eligible Card per 12 consecutive month period', NHIC])
RETURN_RES = ('return-protection', 'shopping', None, [], '退货保障', 'Return Protection',
              f'商家不接受退货时，可在购买后 90 天内向 American Express 退回符合条件的商品，每件最高 $300，每个卡账户每个日历年最高 $1,000；限在美国及其领地购买的商品；页面未写明承保方。{NOTE_ZH}',
              'If the seller will not take back an eligible purchase, it may be returned to American Express within 90 days of purchase, up to $300 per item and $1,000 per calendar year per Card account, for purchases made in the United States or its territories. The page names no underwriter.',
              ['With Return Protection, you may return eligible purchases to American Express',
               'up to $300 per item, up to a maximum of $1,000 per calendar year per Card account'])
GS = 'https://www.americanexpress.com/en-us/account/get-started/'
# pid -> (source title, url, {rule key: spec}). Benefits not listed were not on the page text (or are left to #323).
CARDS = {
    'amex-us-us-delta-skymiles-gold-business-card': (
        'Amex · Delta SkyMiles Gold Business 官方福利页（保障条款）', GS + 'deltagoldbusiness/explore-benefits',
        {'purchase-protection': pp(1000, False), 'extended-warranty': EW, 'rental': RENTAL, 'lost-luggage': BAGGAGE}),
    'amex-us-us-delta-skymiles-platinum-business-card': (
        'Amex · Delta SkyMiles Platinum Business 官方福利页（保障条款）', GS + 'deltaplatinumbusiness/explore-benefits',
        {'purchase-protection': pp(1000, False), 'extended-warranty': EW, 'rental': RENTAL, 'lost-luggage': BAGGAGE,
         'trip-delay': TRIP_DELAY_PLAT}),
    'amex-us-us-delta-skymiles-reserve-business-card': (
        'Amex · Delta SkyMiles Reserve Business 官方福利页（保障条款）', GS + 'deltareservebusiness/explore-benefits',
        {'purchase-protection': pp(10000, True), 'extended-warranty': EW, 'rental': RENTAL, 'lost-luggage': BAGGAGE,
         'trip-cancel': TRIP_CANCEL_RES, 'trip-delay': TRIP_DELAY_RES, 'return-protection': RETURN_RES}),
}
made = 0
for pid, (title, url, specs) in CARDS.items():
    sid = f'card-{pid}-benefits'
    if any(s['id'] == sid for s in sources):
        raise SystemExit(f'already applied: {sid}')
    sources.append({'id': sid, 'url': url, 'title': title, 'checkedAt': CHECKED, 'authority': 'official'})
    market = next(r['market'] for r in rules if r['id'] == f'rule.{pid}.fee-primary')
    for key, (ctype, scenario, basis, excl, zh_title, en_title, zh, en, quotes) in specs.items():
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
                      'coverage': {'type': ctype, 'basis': basis, 'requiresCardPayment': None, 'exclusions': excl}},
            'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
            'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
            'evidence': {'sourceIds': [sid], 'checkedAt': CHECKED, 'verification': 'official-summary',
                         'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
            'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
            'personalState': 'not-in-public-knowledge',
        })
        made += 1
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.amex-delta-business-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
