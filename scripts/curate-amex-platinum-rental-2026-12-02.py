#!/usr/bin/env python3
"""Revise the US Platinum car rental protection from Amex's public Description of Coverage PDF (#326), checked 2026-12-02.

Runs once and offline. The PDF is on americanexpress.com, public and signed out; WebFetch saved it and the first section
(eligibility: "U.S. Platinum Card member") was read as text. Only that section is used; the Puerto Rico and USVI sections are
not. It replaces revision 1 (product page heading only) with excess cover, the countries excluded, the 30-day limit, the
$75,000 MSRP exclusion, personal property limits and the underwriter. The PDF states no dollar cap for the car itself
(it pays the lesser of repair cost, wholesale value or invoice price), so `amount` stays null. Same document family as the
Business Platinum PDF used in #441 (CRLDI-DOC-OSBN-PLAT.pdf).
Still unknown on 2026-12-02: Platinum trip delay / cancellation limits, Gold limits beyond #335/#454, and the business cards
in #447 (product pages: title only, unrendered template or "Header overflow").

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
PID = 'amex-us-us-the-platinum-card'
SID = f'card-{PID}-car-rental-doc'
URL = 'https://www.americanexpress.com/content/dam/amex/us/credit-cards/features-benefits/policies/pdf/CRLDI_DOC_PLAT.pdf'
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


EXCL = 'other than those located in Australia, Ireland, Israel, Italy, Jamaica, and New Zealand.'
ZH = ('官网公开的租车损失与损坏保险说明（Description of Coverage）写明：适用于美国 Platinum Card 持卡人；用该卡预订、拒绝租车公司的全额 CDW、'
      '本人为主租人、还车时用该卡支付全部租金时，保障租赁车辆的损坏或被盗；始终属超额（excess）保险；澳大利亚、爱尔兰、以色列、意大利、牙买加和新西兰的租车公司不在保障内；'
      '连续租期不超过 30 天；原价 $75,000 及以上的车不在保障内；车辆赔付按维修费、批发价或发票价三者较低者计，未写固定上限；'
      '本人和乘客的随身物品各最高 $1,000、全部乘员合计 $2,000；承保方为 AMEX Assurance Company。该说明不是保单本身，具体条件以保单为准。')
EN = ('The official public Description of Coverage says Car Rental Loss and Damage Insurance applies to U.S. Platinum Card members. When the Card is used to reserve, '
      'the full collision damage waiver is declined, the cardmember is the primary renter and the Card pays for the entire rental, it covers damage to or theft of a rental auto. '
      'It is always excess insurance. Rentals from companies in Australia, Ireland, Israel, Italy, Jamaica and New Zealand are not covered; rentals are covered for no more than '
      '30 consecutive days; cars with an original MSRP of $75,000 or more are not covered. The car is paid at the lesser of repair cost, wholesale value or invoice price, with no '
      'fixed cap stated. Personal property is covered up to $1,000 for the cardmember and for passengers, $2,000 in total. Underwritten by AMEX Assurance Company. '
      'The document is not the policy itself.')
HOW_ZH = '该条目基于官网公开的保障说明文件，未逐条核对全部除外责任；核对完整保单、除外责任和所需证明后再判断。'
HOW_EN = 'This is based on the official public Description of Coverage; not every exclusion was reviewed. Check the policy, the exclusions and the claim requirements before relying on it.'
QUOTES = [
    'You are eligible for coverage under the Policy if you are a U.S. Platinum Card member',
    'declines the full Collision Damage Waiver or similar option (CDW), or pays for a partial collision damage waiver',
    'uses the Card to pay for the entire auto rental from the Rental Company at the time of vehicle return',
    EXCL,
    'This coverage is always excess insurance.',
    'In no event shall coverage be provided when the Cardmember rents a Rental Auto beyond 30 consecutive days from the same Rental Company',
    "expensive autos, which means autos with an original manufacturer's suggested retail price of $75,000 or more when new",
    'Cardmember property and Passenger property are each covered for up to $1,000 while the total coverage for all occupants is $2,000.',
    'This coverage is underwritten by AMEX Assurance Company',
]
if any(s['id'] == SID for s in sources):
    raise SystemExit(f'already applied: {SID}')
sources.append({'id': SID, 'url': URL, 'title': 'Amex · Platinum Card 租车损失与损坏保险说明（官方 PDF）', 'checkedAt': CHECKED, 'authority': 'official'})
id = f'rule.{PID}.rental'
prev = sorted((r for r in rules if r['id'] == id), key=lambda r: r['revision'])
if prev and prev[-1]['evidence']['checkedAt'] >= CHECKED:
    raise SystemExit(f'already applied: {id}')
rev = prev[-1]['revision'] + 1 if prev else 1
market = next(r['market'] for r in rules if r['id'] == f'rule.{PID}.fee-primary')
rules.append({
    'id': id, 'revision': rev, 'revisionId': f'{id}@{CHECKED}.{rev}', 'supersedes': prev[-1]['revisionId'] if prev else None,
    'status': 'published', 'kind': 'benefit', 'productIds': [PID], 'market': market, 'category': 'protection',
    'scenarioIds': ['ground-transport'], 'programmeIds': [],
    'content': {'title': '租车损坏保障', 'summary': txt(ZH, EN), 'howToUse': [ZH, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
    'original': {'lang': 'en-US', 'title': 'Car Rental Loss and Damage Insurance', 'summary': EN, 'howToUse': [HOW_EN],
                 'quotes': [{'sourceId': SID, 'text': q} for q in QUOTES]},
    'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
              'coverage': {'type': 'rental-car', 'basis': None, 'requiresCardPayment': None, 'exclusions': [EXCL]}},
    'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
    'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': ZH},
    'evidence': {'sourceIds': [SID], 'checkedAt': CHECKED, 'verification': 'official-summary',
                 'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
    'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
    'personalState': 'not-in-public-knowledge',
})
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.amex-platinum-rental-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', 1)
