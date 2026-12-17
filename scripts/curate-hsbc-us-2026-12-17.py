#!/usr/bin/env python3
"""HSBC US records that a card batch cannot carry (#1188): foreign fee, protections and transfer partners.

Offline by design; run once, after curate-card-batch.py on batch-24. Every quote was checked on 2026-12-17 against the
signed-out product pages, the two Rewards & Benefits guides (effective September 16, 2026) and the comparison guide
(printed 11/2026):

  python3 scripts/curate-hsbc-us-2026-12-17.py --pages DIR           # check the quotes and write
  python3 scripts/curate-hsbc-us-2026-12-17.py --pages DIR --check   # check only

Where HSBC's own papers disagree the benefits guide is used, because it holds the terms: the comparison guide says baggage
delay pays up to $1,000 per loss, the guide up to $250 per claim. The comparison guide also lists a 1-year extended
warranty for Premier that the Premier guide has no terms for, so it is not recorded.

Transfers: the comparison guide names 10 airlines (it says 11) and 2 hotels. No rate is published, so none is recorded.

Needs opencc-python-reimplemented on PYTHONPATH.
"""
import argparse
import importlib.util
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import i18n_catalog  # noqa: E402

spec = importlib.util.spec_from_file_location('curate_card_batch', Path(__file__).resolve().parent / 'curate-card-batch.py')
batch_script = importlib.util.module_from_spec(spec)
spec.loader.exec_module(batch_script)

CHECKED, REVIEW_AFTER = '2026-12-17', '2027-03-17'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
PREMIER, ELITE = 'hsbc-us-premier-world-mastercard', 'hsbc-us-elite-world-elite-mastercard'
BOTH = [PREMIER, ELITE]
PAGE = {f'card-{PREMIER}': 'hsbc-us-premier', f'card-{ELITE}': 'hsbc-us-elite', f'card-{PREMIER}-guide': 'hsbc-us-premier-guide',
        f'card-{ELITE}-guide': 'hsbc-us-elite-guide', f'card-{PREMIER}-compare': 'hsbc-us-compare', f'card-{ELITE}-compare': 'hsbc-us-compare'}
MARKET = {'country': 'US', 'issuer': 'HSBC US'}
REWARDS = 'programme.hsbc-rewards-us'

HOW_ZH = '该条目仅为福利指南摘要；理赔前核对指南全文的除外责任、期限和所需证明。'
HOW_EN = 'This is a summary of the benefits guide; check its full exclusions, deadlines and claim papers before relying on it.'
TICKET = 'You must pay the entire cost of the common carrier ticket(s) with your covered card'
# key, coverage type, scenario, basis, needs card payment, exclusions, title, summary, quotes, cards
PROTECTIONS = [
    ('rental', 'rental-car', 'ground-transport', 'secondary', True, ['All trucks, pickups, full-size vans mounted on truck chassis'],
     '租车损坏保障', 'MasterRental car rental coverage',
     '全程用本卡付租车费并拒绝租车公司的碰撞险，租期不超过 31 天，保车辆损坏和被盗。次于你的车险；在美国以外没有其他保险适用时按主要保障计。卡车、皮卡、房车、摩托车等除外。',
     'Pay the whole rental with the card and decline the rental company\'s collision waiver: covers damage and theft for rentals of up to 31 days. Secondary to your own insurance, but primary outside the U.S. when no other insurance applies. Trucks, pickups, campers and motorcycles, among others, are excluded.',
     ['You must initiate and then pay for the entire rental agreement (tax, gasoline, and airport fees are not considered rental charges) with your covered card',
      'We will pay for the following on a secondary basis:', 'All trucks, pickups, full-size vans mounted on truck chassis'], BOTH),
    ('trip-cancellation', 'trip-cancellation', 'travel', None, None, [],
     '行程取消与中断保障', 'Trip cancellation and interruption insurance',
     '全额用本卡付公共交通票款，因本人或直系亲属身故、受伤、生病，或承运人破产而取消或中断行程，每人最多赔 1,500 美元不可退票款；先由其他保险赔付。已有病症等除外。',
     'Charge the whole common carrier fare to the card: up to $1,500 per insured person of non-refundable fare if a trip is cancelled or interrupted by death, injury or illness of you or immediate family, or the carrier\'s insolvency. Pays after other insurance; pre-existing conditions are excluded.',
     ['passenger fare(s) up to $1,500 per Insured Person', 'This benefit is excess of any other insurance or indemnity available to you.'], BOTH),
    ('travel-accident', 'travel-insurance', 'travel', None, None, [],
     '旅行意外险', 'Travel accident insurance',
     '全额用本卡付公共交通票款时自动生效，保途中意外身故或伤残，最高 100 万美元；不是医疗保险。',
     'Automatic when the whole passenger fare is charged to the card: up to $1,000,000 for accidental death or dismemberment on the trip. It is not medical insurance.',
     ['$1,000,000 Travel Accident Insurance', 'automatically insured against accidental loss of life, limb, sight, speech or hearing occurring on a common carrier covered trip'], BOTH),
    ('baggage-delay', 'baggage-delay', 'airport', 'secondary', True, [],
     '行李延误保障', 'Baggage delay coverage',
     '全额用本卡付票款，托运行李延误时报销应急用品，每次最多 250 美元，每 12 个月最多 2 次；次于其他保障。指南没有写最短延误时数。',
     'Pay the whole ticket with the card: emergency replacement items up to $250 per claim, two claims per 12 months, when checked baggage is delayed. Secondary to other coverage.',
     [TICKET, 'Coverage is secondary to any other applicable insurance', 'Coverage is limited to the actual cost, up to $250 per claim'], BOTH),
    ('lost-luggage', 'lost-luggage', 'airport', 'secondary', True, [],
     '行李遗失或损坏保障', 'Lost or damaged luggage coverage',
     '全额用本卡付票款，托运或随身行李遗失或损坏，每次最多赔 1,500 美元，每 12 个月最多 2 次；次于其他保障。',
     'Pay the whole ticket with the card: up to $1,500 per incident, twice per 12 months, for checked or carry-on luggage lost or damaged. Secondary to other coverage.',
     [TICKET, 'Coverage is secondary to any other applicable insurance', 'Coverage is limited to the actual cost, up to $1,500 per incident'], BOTH),
    ('purchase-protection', 'purchase-protection', 'shopping', 'secondary', None, [],
     '购物保障', 'Purchase assurance',
     '全额用本卡购买的新品，90 天内被盗或损坏，每次最多赔 1,000 美元，每 12 个月合计 25,000 美元；次于其他保障。',
     'New items bought entirely with the card are covered for 90 days against theft and damage: up to $1,000 per loss and $25,000 per 12 months. Secondary to other coverage.',
     ['You must purchase the new item entirely with your covered card', 'This coverage is secondary to any other applicable insurance', 'A maximum of $1,000 per loss and a total of $25,000 per cardholder account'], BOTH),
    ('extended-warranty', 'extended-warranty', 'shopping', None, None, [],
     '延长保修', 'Extended warranty',
     '全额用本卡购买、原厂保修不超过 24 个月的商品，保修期加倍，最多延长 24 个月；赔付不超过刷卡金额或 10,000 美元中较低者。',
     'Doubles the manufacturer warranty by up to 24 months on items bought entirely with the card whose warranty is 24 months or less; pays no more than the amount charged or $10,000.',
     ['Extended Warranty doubles the original manufacturer warranty up to a maximum of twenty-four (24) months', 'exceed the actual amount charged on your covered card or $10,000, whichever is less'], [ELITE]),
    ('travel-medical', 'travel-insurance', 'travel', 'secondary', None, [],
     '旅行紧急医疗保障', 'Emergency medical coverage while travelling',
     '离家至少 100 英里的旅途中突发疾病或意外受伤的紧急医疗（邮寄地址在纽约州的不限里程），每人最多 2,500 美元，自付 50 美元；紧急疾病每天最多 500 美元；先由你自己的保险赔付。保到回程或第 60 天午夜，以较早者为准；指南列明的部分国家不保。',
     'Emergency treatment for illness or accidental injury on a trip at least 100 miles from home (no distance rule for New York State mailing addresses), up to $2,500 per person less a $50 deductible, and $500 a day for emergency illness. Your own insurance pays first. Cover ends when you return or at midnight of day 60, whichever is sooner, and some countries named in the guide are excluded.',
     ['Each covered individual can receive up to USD $2,500 in coverage.', 'Because coverage is secondary, file with your own insurance company first',
      'At locales 100 miles or more from your home', 'until midnight of the 60th day of your trip'], [ELITE]),
]
PARTNERS = [
    ('programme.aer-lingus-aerclub', 'Aer Lingus AerClub'), ('programme.avianca-lifemiles', 'Avianca Life Miles'),
    ('programme.the-british-airways-club', 'British Airways Avios'), ('programme.emirates-skywards', 'Emirates Skywards'),
    ('programme.eva-infinity-mileagelands', 'EVA AIR'), ('programme.air-france-klm-flying-blue', 'Flying Blue KLM Air France'),
    ('programme.qatar-privilege-club', 'Qatar Airways'), ('programme.iberia-club', 'Iberia Plus Airways'),
    ('programme.tap-miles-go', 'Air Portugal Miles&Go'), ('programme.turkish-miles-smiles', 'Turkish Airlines Miles&Smiles'),
    ('programme.all-accor', 'Accor Live Limitless'), ('programme.wyndham-rewards', 'Wyndham Rewards'),
]
TRANSFER_QUOTES = ['There is currently no minimum or maximum number of Points that can be transferred using Rewards for Miles.',
                   'Points transfers generally cannot be cancelled or reversed', 'within 5 days, however, for some programs it may take up to 14 days']
FTF = 'No foreign transaction fees'


def check(pages):
    text = {s: batch_script.clean((Path(pages) / f'{p}.txt').read_text()) for s, p in PAGE.items()}
    missing = []

    def need(source, quote):
        if batch_script.clean(quote) not in text[source]:
            missing.append(f'{source}: {quote}')
    for pid in BOTH:
        need(f'card-{pid}', FTF)
        for quote in TRANSFER_QUOTES:
            need(f'card-{pid}-guide', quote)
    for row in PROTECTIONS:
        for pid in row[-1]:
            for quote in row[-2]:
                need(f'card-{pid}-guide', quote)
    for _, name in PARTNERS:
        need(f'card-{PREMIER}-compare', name)
    if missing:
        raise SystemExit('Quotes not in the saved issuer pages:\n' + '\n'.join(missing))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--pages', required=True)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    check(args.pages)
    if args.check:
        print('checked; nothing written')
        return
    load = lambda p: json.loads(p.read_text())
    write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
    rules, manifest, entities = load(base / 'rules.json'), load(base / 'manifest.json'), load(base / 'entities.json')
    if any(r['id'] == f'rule.{PREMIER}.foreign-transaction-fee' for r in rules):
        raise SystemExit('already applied; change a rule with a new revision')
    tr = i18n_catalog.load(root)

    def txt(zh, en):
        tr['en-US'].setdefault(zh, en)
        tr['zh-TW'].setdefault(zh, batch_script.traditional(zh).replace('賬', '帳'))
        return zh

    def rule(id, kind, pids, category, scenes, programmes, content, terms, sources, supports, **extra):
        rules.append({
            'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None, 'status': 'published', 'kind': kind,
            'productIds': pids, 'market': MARKET, 'category': category, 'scenarioIds': scenes, 'programmeIds': programmes,
            'content': content, 'terms': terms, **extra,
            'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
            'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': content['summary']},
            'evidence': {'sourceIds': sources, 'checkedAt': CHECKED, 'verification': 'official-summary', 'supports': supports, 'fullTermsReviewed': False},
            'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
            'personalState': 'not-in-public-knowledge',
        })

    def original(title, summary, how, source, quotes):
        return {'lang': 'en-US', 'title': title, 'summary': summary, 'howToUse': how, 'quotes': [{'sourceId': source, 'text': q} for q in quotes]}

    none_en, step_en = 'No foreign transaction fee.', 'Check the current official pricing terms before you pay.'
    none_zh = txt('发卡行公布不收境外交易手续费；商户、ATM 或汇率换算方的费用不在内。', none_en)
    step_zh = txt('刷卡前以当前官方费率条款为准。', step_en)
    for pid in BOTH:
        source = f'card-{pid}'
        rule(f'rule.{pid}.foreign-transaction-fee', 'fee', [pid], 'fee', ['card-ownership'], [],
             {'title': txt('境外交易手续费', 'Foreign transaction fee'), 'summary': none_zh, 'sourceText': FTF, 'howToUse': [step_zh, none_zh], 'translatedFrom': 'en-US'},
             {'period': 'foreign-transaction', 'rate': 0, 'amount': None}, [source], ['content.summary', 'content.sourceText', 'terms'],
             original=original('Foreign transaction fee', none_en, [step_en, none_en], source, [FTF]))
    for key, kind, scene, basis, paid, exclusions, title_zh, title_en, zh, en, quotes, pids in PROTECTIONS:
        for pid in pids:
            source = f'card-{pid}-guide'
            rule(f'rule.{pid}.{key}', 'benefit', [pid], 'protection', [scene], [],
                 {'title': txt(title_zh, title_en), 'summary': txt(zh, en), 'sourceText': quotes[0], 'howToUse': [zh, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
                 {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                  'coverage': {'type': kind, 'basis': basis, 'requiresCardPayment': paid, 'exclusions': exclusions}},
                 [source], ['content.summary', 'content.sourceText', 'terms', 'validity'], original=original(title_en, en, [HOW_EN], source, quotes))

    summary = txt('HSBC US 的公开资料列出本伙伴，但没有写比例，因此不计算里程。没有最低或最高转点数；通常 5 天内到账，部分计划最多 14 天；转出后一般不能撤销，只有主卡持卡人能转。不授予精英会籍。',
                  'HSBC US names this partner but publishes no rate, so no miles are worked out. There is no minimum or maximum; points usually arrive within 5 days, up to 14 for some programmes. Transfers generally cannot be reversed, and only the primary cardholder can make them. Grants no elite status.')
    steps = ['转点前在银行转点页核对当前比例、最低数量和费用。', '转点通常不可撤销，由你自己决定和确认；知识库不代办，也不代表你的账号已关联。']
    assert all(s in tr['en-US'] and s in tr['zh-TW'] for s in steps)
    for to, _ in PARTNERS:
        name = next(e['name'] for e in entities['programmes'] if e['id'] == to)
        rule(f'rule.{REWARDS}.transfer-{to.split(".", 1)[1]}', 'transfer-relationship', BOTH, 'transfer', ['reward-redemption'], [REWARDS, to],
             {'title': txt(name, name), 'summary': summary, 'howToUse': steps},
             {'relationship': 'transfer-only', 'fromProgrammeId': REWARDS, 'toProgrammeId': to, 'ratio': None, 'minimumPoints': None, 'incrementPoints': None,
              'maximumPoints': None, 'estimatedTime': None, 'fees': None, 'final': True, 'appliesTo': 'linked-products', 'grantsEliteStatus': False, 'accountLinked': None},
             [f'card-{PREMIER}-compare', f'card-{PREMIER}-guide', f'card-{ELITE}-guide'], ['content.summary', 'terms', 'validity'],
             transferRate={'rate': None, 'condition': None, 'statement': None})

    manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.hsbc-us'
    write(base / 'rules.json', rules)
    write(base / 'manifest.json', manifest)
    i18n_catalog.save(root, tr, 'knowledge')
    print('rules', len(rules))


if __name__ == '__main__':
    main()
