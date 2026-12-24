#!/usr/bin/env python3
"""Fees, earning and benefits for the first BOC HK, Hang Seng, Mox and Citi HK cards (#1358).

Offline by design; run once. Every quote is checked against the saved signed-out issuer page or PDF text kept in the
local reservoir (~/.cardybara/reservoir, outside Git; override with --reservoir). A quote that is not in the saved text
stops the run. Needs opencc-python-reimplemented on PYTHONPATH.

  python3 scripts/curate-hk-first-cards-2026-12-24.py            # check the quotes and write
  python3 scripts/curate-hk-first-cards-2026-12-24.py --check    # check only

CNCBI Motion (both products): the issuer refused the page request on 2026-12-24 (HTTP 567), so nothing is recorded for
it and the manifest lists the fact as unknown. A bonus rate with an end date carries it in `validity`; offers that are
campaigns (welcome gifts, hotel and pet offers) are not recorded here.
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

CHECKED, REVIEW_AFTER = '2026-12-24', '2027-03-24'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
INF, SIG = 'boc-hk-hk-boc-cheers-visa-infinite-card', 'boc-hk-hk-boc-cheers-visa-signature-card'
MOX, HASE, CITI = 'mox-hk-mox-credit', 'hang-seng-hk-enjoy-card', 'citi-hk-hk-citi-premiermiles-card'
CNCBI = ['cncbi-hk-cncbi-motion-credit-card', 'cncbi-hk-cncbi-motion-credit-card-virtual']
MILES, CITI_HK = 'programme.cathay-asia-miles', 'programme.citi-thankyou-hk'

# source id -> (reservoir dir, text file name part, url, zh title, en title)
SOURCES = {
    'boc-cheers-tnc': (INF, 'cheers-TnC-TC-pdf', 'https://www.bochk.com/dam/boccreditcard/cheers_TnC_TC.pdf', '中银香港 · Cheers Card 推广条款（中文）', 'BOC HK · Cheers Card promotion terms (Chinese)'),
    'boc-cheers-page': (INF, 'cheerscard-eng-index', 'https://www.bochk.com/dam/boccreditcard/cheerscard/eng/index.html', '中银香港 · Cheers Card 产品页', 'BOC HK · Cheers Card product page'),
    'boc-kfs': (INF, 'key-facts-statement-eng', 'https://www.bochk.com/creditcard/bocci/agt/key_facts_statement_eng.pdf', '中银香港 · 信用卡 Key Facts Statement', 'BOC HK · Credit Card Key Facts Statement'),
    'mox-credit-page': (MOX, 'mox-com-features-mox-credit', 'https://mox.com/features/mox-credit/', 'Mox · Mox Credit 产品页', 'Mox · Mox Credit product page'),
    'mox-credit-kfs': (MOX, 'Mox-Credit-Key-Facts-Statement', 'https://mox.com/static/251106_Mox_Credit_Key_Facts_Statement.pdf', 'Mox · Mox Credit Key Facts Statement', 'Mox · Mox Credit Key Facts Statement'),
    'hase-enjoy-page': (HASE, 'enjoy-card', 'https://www.hangseng.com/en-hk/personal/cards/products/co-branded/enjoy-card/', '恒生 · enJoy 卡产品页', 'Hang Seng · enJoy Card product page'),
    'hase-kfs': (HASE, 'terms-enjoy-eng', 'https://www.hangseng.com/content/dam/hase/config/personal/cards/pdfs/en_HK/terms_enjoy_eng.pdf', '恒生 · 信用卡 Key Facts Statement', 'Hang Seng · Credit Card Key Facts Statement'),
    'citi-pm-page': (CITI, 'premiermiles-card-index', 'https://www.citibank.com.hk/en/credit-cards/premiermiles-card/index.html', '花旗香港 · PremierMiles 产品页', 'Citi HK · PremierMiles product page'),
    'citi-kfs': (CITI, 'fee-schedule', 'https://www.citibank.com.hk/english/credit-cards/pdf/fee-schedule.pdf', '花旗香港 · 信用卡 Key Facts Statement 与收费表', 'Citi HK · Credit Card Key Facts Statement and fee schedule'),
}
RESERVOIR = Path.home() / '.cardybara/reservoir'
NONE = {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None}
BOC_PROMO = {**NONE, 'effectiveFrom': '2026-07-01', 'effectiveThrough': '2026-12-31'}
PROMO_QUOTE = '推廣期由 2026 年 7 月 1 日起至 2026 年 12 月 31 日'
CAP_NOTE_ZH = '封顶按主卡和附属卡合并计算。'

# Local dining and travel (foreign-currency retail) bonus, per the promotion terms; pet spending has no purchase category here.
BOC_EARN = {
    INF: dict(extra=9, total=10, dining_cap=10000, travel_cap=25000, dq='首 HK $10,000 合資格餐飲', tq='首 HK $25,000 合資格旅遊', mult=1.5,
              bq='10X Gift Points'),
    SIG: dict(extra=7, total=8, dining_cap=7500, travel_cap=18750, dq='首 HK $7,500 合資格餐飲', tq='首 HK $18,750 合資格旅', mult=1.875,
              bq='8X Gift Points'),
}
BOC_ACCOUNT_QUOTE = {INF: 'HK$3,800 (Annual fee waiver for the first year)', SIG: 'HK$2,000 (Annual fee waiver for the first year)'}
BOC_SUPP_QUOTE = {INF: 'HK$3,800 HK$1,900', SIG: 'Visa Signature Card HK$2,000 HK$1,000'}
BOC_SUPP = {INF: 1900, SIG: 1000}
BOC_FEE = {INF: 3800, SIG: 2000}
NEW_LABELS = {
    '餐饮和宠物（月签满 HK$5,000）': ([{'uses': ['dining'], 'condition': 'monthly-spend-threshold'}], 'dining'),
    '外币消费（月签满 HK$5,000）': ([{'foreign': True, 'condition': 'monthly-spend-threshold'}], 'travel'),
    '外币消费（月签满 HK$20,000）': ([{'foreign': True, 'condition': 'monthly-spend-threshold'}], 'travel'),
    '超市': ([{'uses': ['supermarket']}], 'shopping'),
    '所有消费（Mox+）': ([{'condition': 'mox-plus-required'}], 'general'),
    '所有消费（亚洲万里通）': ([{'condition': 'rewards-mode-asia-miles'}], 'general'),
    '所有消费（亚洲万里通，Mox+）': ([{'condition': 'rewards-mode-asia-miles'}], 'general'),
    '指定商户 yuu 积分（最高 4 倍）': ([{'condition': 'selected-merchants'}], 'general'),
}

TRANSFER_PARTNERS = [
    ('programme.cathay-asia-miles', 'Cathay'), ('programme.the-british-airways-club', 'British Airways Executive Club'),
    ('programme.eva-infinity-mileagelands', 'Eva Air Infinity MileageLands'), ('programme.etihad-guest', 'Etihad Guest'),
    ('programme.air-france-klm-flying-blue', 'Flying Blue'), ('programme.qantas-frequent-flyer', 'Qantas Frequent Flyer'),
    ('programme.qatar-privilege-club', 'Qatar Airways Privilege Club'), ('programme.singapore-krisflyer', 'Singapore Airlines KrisFlyer'),
    ('programme.thai-royal-orchid-plus', 'Thai Airways Royal Orchid Plus'), ('programme.virgin-atlantic-flying-club', 'Virgin Atlantic Flying Club'),
    ('programme.ihg-one-rewards', 'IHG Rewards Club'),
]


def load_text(source):
    dirname, part, *_ = SOURCES[source]
    files = sorted((RESERVOIR / 'raw' / dirname).glob(f'*/*{part}*.txt'))
    if not files:
        raise SystemExit(f'no saved text for {source} in the reservoir')
    return files[-1]


def raw_ref(source):
    path = load_text(source)
    rec = next(r for r in json.loads((path.parent / 'manifest.json').read_text()) if r.get('textFile') == path.name)
    return {'url': rec['url'], 'fetchedAt': rec['fetchedAt'], 'sha256': rec['sha256'], 'file': f'raw/{path.parent.parent.name}/{path.parent.name}/{path.name}'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--reservoir')
    parser.add_argument('--parts', default='mox,citi', help='comma list of boc, mox, hase, citi')
    args = parser.parse_args()
    global RESERVOIR
    parts = set(args.parts.split(','))
    if args.reservoir:
        RESERVOIR = Path(args.reservoir)
    load = lambda p: json.loads(p.read_text())
    write = lambda p, d, indent=2: p.write_text(json.dumps(d, ensure_ascii=False, indent=indent) + '\n')
    PART_OF = {'boc-cheers-tnc': 'boc', 'boc-cheers-page': 'boc', 'boc-kfs': 'boc', 'mox-credit-page': 'mox', 'mox-credit-kfs': 'mox', 'hase-enjoy-page': 'hase', 'hase-kfs': 'hase', 'citi-pm-page': 'citi', 'citi-kfs': 'citi'}
    texts = {s: batch_script.clean(load_text(s).read_text()) for s in SOURCES if PART_OF[s] in parts}
    missing = []
    rules = load(base / 'rules.json')
    manifest, sources, entities = load(base / 'manifest.json'), load(base / 'sources.json'), load(base / 'entities.json')
    products, overrides = load(root / 'src/data/card-products.json'), load(root / 'src/data/card-product-overrides.json')
    categories, logos, taxonomy = load(root / 'src/data/earning-categories.json'), load(root / 'src/data/logos.json'), load(base / 'taxonomy.json')
    if any(r['id'].startswith('rule.') and any(r['id'].startswith(f'rule.{x}.') for x in (INF, MOX, HASE, CITI)) for r in rules):
        raise SystemExit('already applied; change a rule with a new revision')
    tr = i18n_catalog.load(root)

    def txt(zh, en):
        tr['en-US'].setdefault(zh, en)
        tr['zh-TW'].setdefault(zh, batch_script.traditional(zh).replace('賬', '帳'))
        return zh

    def need(source, quote):
        if len(quote.split()) > 22 or len(quote) > 300:
            missing.append(f'{source}: quote too long: {quote}')
        if batch_script.clean(quote) not in texts[source]:
            missing.append(f'{source}: {quote}')

    steps = [txt('先核对卡种、当前官方条款和适用条件。', 'Check the card, the current official terms and any conditions first.'),
             txt('个人资格、登记和剩余额度未核实；知识库不代办操作。', 'Personal eligibility, enrollment and remaining amounts are unverified; this library performs nothing.')]

    def rule(pid, key, kind, category, scenes, programmes, title, summary, source, quote, terms, original=None, validity=None, facets=None, extra_quotes=()):
        need(source, quote)
        for q in extra_quotes:
            need(source, q[1] if isinstance(q, tuple) else q)
        product = next(p for p in products['products'] if p['id'] == pid)
        id = f'rule.{pid}.{key}'
        rules.append({
            'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None, 'status': 'published', 'kind': kind,
            'productIds': [pid], 'market': {'country': 'HK', 'issuer': product['bank']}, 'category': category, 'scenarioIds': scenes, 'programmeIds': programmes,
            'content': {'title': title, 'summary': summary, 'sourceText': quote, 'howToUse': [steps[0], summary, steps[1]]},
            'terms': terms, 'validity': {**NONE, **(validity or {})},
            'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': summary},
            'evidence': {'sourceIds': [source], 'checkedAt': CHECKED, 'verification': 'official-summary', 'supports': ['content.summary', 'content.sourceText', 'terms', 'validity'], 'fullTermsReviewed': False, 'rawRef': raw_ref(source)},
            'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
            'personalState': 'not-in-public-knowledge',
        })
        if original:
            lang, o_title, o_summary = original
            rules[-1]['content']['translatedFrom'] = lang
            rules[-1]['original'] = {'lang': lang, 'title': o_title, 'summary': o_summary, 'howToUse': [o_summary], 'quotes': [{'sourceId': source, 'text': q} for q in [quote, *[x for x in extra_quotes]]]}
        if facets:
            rules[-1]['facets'] = facets

    def fee(pid, role, amount, source, quote, zh, en, key=None):
        title = txt('主卡年费' if role == 'primary' else '附属卡年费', 'Primary annual fee' if role == 'primary' else 'Additional card annual fee')
        rule(pid, f'fee-{role}', 'fee', 'fee', ['card-ownership'], [], title, txt(zh, en), source, quote,
             {'amount': amount, 'currency': 'HKD', 'period': 'annual-fee', 'billingCycle': 'issuer-account-terms', 'cardholderRole': role, 'actualCharge': None})

    def ftf(pid, source, quote, rate, zh, en, period='foreign-transaction', key='foreign-transaction-fee'):
        rule(pid, key, 'fee', 'fee', ['card-ownership'], [], txt('境外交易手续费', 'Foreign transaction fee'), txt(zh, en), source, quote,
             {'period': period, 'rate': rate, 'amount': None}, original=('en-HK', 'Foreign transaction fee', en))

    def earning(pid, key, label, multiplier, unit, zh, en, source, quote, validity=None, cap=None, after=None, currency=None, programmes=(), extra_quotes=()):
        title = txt(label, label)
        terms = {'multiplier': multiplier, 'unit': unit, 'spendCategory': title, 'spendCap': cap, 'creditedSpendMayNotEarn': None}
        if currency:
            need(source, currency[1])
            terms['rewardCurrency'] = {'name': currency[0], 'cash': False, 'sourceText': currency[1]}
        if after is not None:
            terms['afterCapPercent'] = after
        rule(pid, key, 'earning-rate', 'earning', ['reward-redemption'], list(programmes), title, txt(zh, en), source, quote, terms, validity=validity, extra_quotes=extra_quotes)

    # Spend categories the chooser needs for the new labels.
    for label in ('基本积分', '港币基本积分', '外币基本积分', '所有消费'):
        assert label in categories['spendCategories'], label

    # --- BOC Cheers (HK) ---
    if 'boc' in parts:
        for pid in (INF, SIG):
            e = BOC_EARN[pid]
            fee(pid, 'primary', BOC_FEE[pid], 'boc-cheers-page', BOC_ACCOUNT_QUOTE[pid], '公布标准主卡年费；首年免年费，之后收费。持 BOC 私人银行、私人财富或财富管理账户的主卡持卡人可豁免（页面原文），个人是否符合未核实。',
                'Published standard primary fee, waived in the first year. Main cardholders with a BOC Private Banking, Private Wealth or Wealth Management account are exempt per the page; personal eligibility is unverified.')
            fee(pid, 'additional', BOC_SUPP[pid], 'boc-kfs', BOC_SUPP_QUOTE[pid], '公布标准附属卡年费（KFS，2026-08-17 版，卡种行）；产品页写附属卡永久免年费，两者不一致，以条款为准。',
                'Published standard supplementary fee from the KFS (17 Aug 2026 edition); the product page says supplementary cards are waived for life. The two disagree, so check the terms.')
            ftf(pid, 'boc-kfs', '1.95% of every transaction effected in a currency other than Hong Kong dollar', 1.95,
                '发卡行公布 Visa/Mastercard 卡每笔非港元交易收 1.95%；在香港以外以港元结算另收 1% 加成。', 'Published: 1.95% of every Visa or Mastercard transaction in a currency other than Hong Kong dollar; a 1% markup applies to Hong Kong dollar transactions made outside Hong Kong.')
            earning(pid, 'earning-base', '基本积分', 15, 'HKD-per-mile', '基本签账积分每港币 1 元 1 分；15 分换 1 亚洲万里通里数，约每 15 港币 1 里。积分兑里数比例见产品页，计分按该比例换算。',
                    'Base: 1 Gift Point per HK$1; 15 Gift Points = 1 Asia Mile, so about HK$15 per mile. Converted at the rate on the product page.',
                    'boc-cheers-tnc', 'HK$1=1 分基本簽賬積分', programmes=[MILES], extra_quotes=())
            need('boc-cheers-page', 'Conversion rate of 15 Gift Points = 1 Asia Mile')
            earning(pid, 'earning-bonus-dining', '餐饮和宠物（月签满 HK$5,000）', round(15 / e['total'], 3), 'HKD-per-mile',
                    f"推广期内每月零售签账满 HK$5,000 后，本地港币餐饮和宠物消费共 {e['total']} 倍积分（含基本 1 分），按 15 分 1 里约每 {round(15 / e['total'], 3):g} 港币 1 里；该类每月最多 HK${e['dining_cap']:,} 获额外积分。推广期 2026-07-01 至 2026-12-31。",
                    f"Promotion: with HK$5,000 of monthly retail spend, local Hong Kong dollar dining and pet spend earns {e['total']}X Gift Points including the base, about HK${round(15 / e['total'], 3):g} per mile at 15 points a mile; bonus capped at the first HK${e['dining_cap']:,} a month. Runs 1 Jul to 31 Dec 2026.",
                    'boc-cheers-tnc', e['dq'], validity=BOC_PROMO, cap={'amount': e['dining_cap'], 'currency': 'HKD', 'period': 'calendar-month'}, programmes=[MILES], extra_quotes=(PROMO_QUOTE,))
            earning(pid, 'earning-bonus-travel', '外币消费（月签满 HK$5,000）', round(15 / e['total'], 3), 'HKD-per-mile',
                    f"推广期内每月零售签账满 HK$5,000 后，外币零售消费共 {e['total']} 倍积分；每月最多 HK${e['travel_cap']:,} 获额外积分。以外币结算，以港币结算的外币签账不计。推广期 2026-07-01 至 2026-12-31。",
                    f"Promotion: with HK$5,000 of monthly retail spend, foreign-currency retail spend earns {e['total']}X Gift Points; bonus capped at the first HK${e['travel_cap']:,} a month. Spend settled in Hong Kong dollars does not count. Runs 1 Jul to 31 Dec 2026.",
                    'boc-cheers-tnc', e['tq'], validity=BOC_PROMO, cap={'amount': e['travel_cap'], 'currency': 'HKD', 'period': 'calendar-month'}, programmes=[MILES], extra_quotes=(PROMO_QUOTE,))
            if pid == INF:
                rule(pid, 'lounge', 'benefit', 'lounge', ['airport'], [], txt('机场贵宾室', 'Airport lounge access'),
                     txt('每季累计签账满 HK$15,000，可享 2 次免费机场贵宾室（指定 Plaza Premium Lounge）。', 'Two complimentary lounge visits for each quarter in which spending reaches HK$15,000, at designated Plaza Premium lounges.'),
                     'boc-cheers-page', '2 Complimentary accesses upon accumulated HK$15,000 spending per quarter',
                     {'category': 'lounge', 'period': 'calendar-quarter', 'amount': None, 'currency': None, 'requiresEnrollment': None},
                     original=('en-HK', 'Airport lounge access', 'Two complimentary lounge visits for each quarter in which spending reaches HK$15,000.'),
                     facets={'form': 'access', 'unlock': {'type': 'unknown'}, 'quota': {'uses': 2, 'period': 'calendar-quarter'}})


    # --- Mox Credit ---
    if 'mox' in parts:
        fee(MOX, 'primary', 0, 'mox-credit-kfs', 'Annual membership fee HKD0.', '发卡行公布年费为零。', 'The issuer publishes a zero annual fee.')
        ftf(MOX, 'mox-credit-kfs', '1.95% of every transaction (including refunds) effected in a currency other than Hong Kong dollars', 1.95,
            'Key Facts Statement（2025-11-06 版）：非港元交易每笔 1.95%（万事达 1% 加 Mox 0.95%）。产品页另写选亚洲万里通模式时海外消费 0% 外币手续费（注脚要求选亚洲万里通）；两者不一致，此处按 KFS 记 1.95%，0% 只作未核实说明。', 'Key Facts Statement (6 Nov 2025 edition): 1.95% of every non-Hong Kong dollar transaction (1% Mastercard plus 0.95% Mox). The product page separately says 0% FX fees in Asia Miles mode (its footnote requires Asia Miles). The two disagree, so 1.95% is recorded from the KFS and the 0% is an unverified note.')
        need('mox-credit-page', '0% FX Fees. Unlimited Asia Miles.')
        need('mox-credit-page', 'Asia Miles have to be chosen as your Spending Rewards Scheme')
        earning(MOX, 'earning-cashback', '所有消费', 1, 'cashback-percent', '现金回赠模式下基本 1%，无上限；自 2026-09-01 起。升级 Mox+ 为 2%（见另一条）。', 'In CashBack mode, 1% on eligible spend with no cap, from 1 Sep 2026. Mox+ raises it to 2%.',
                'mox-credit-page', 'If you do not have Mox+, you can receive 1% CashBack or HKD10 = 1 Asia Mile', validity={**NONE, 'effectiveFrom': '2026-09-01'})
        earning(MOX, 'earning-cashback-plus', '所有消费（Mox+）', 2, 'cashback-percent', '持有 Mox+ 的现金回赠模式为 2%；Mox+ 的条件页面未写清，未核实。', 'With Mox+ the CashBack rate is 2%; the Mox+ conditions are not stated on this page and are unverified.',
                'mox-credit-page', 'you can receive 2% CashBack or HKD5 = 1 Asia Mile', validity={**NONE, 'effectiveFrom': '2026-09-01'})
        earning(MOX, 'earning-supermarket', '超市', 3, 'cashback-percent', '现金回赠模式下，万事达分类为超市和杂货店的消费 3%，无上限。', 'In CashBack mode, 3% at supermarkets and grocery stores as classified by Mastercard, with no cap.',
                'mox-credit-page', 'Earn unlimited 3% CashBack on the amount of eligible Mox Credit Card transaction made at supermarkets and grocery stores')
        earning(MOX, 'earning-miles', '所有消费（亚洲万里通）', 10, 'HKD-per-mile', '亚洲万里通模式下每 HK$10 得 1 里，无上限；切换奖赏模式收 HK$50（Mox+ 可豁免）。', 'In Asia Miles mode, one mile per HK$10, no cap. Switching reward mode costs HK$50 unless waived with Mox+.',
                'mox-credit-page', 'HKD10 = 1 Asia Mile on the amount of the eligible Mox Credit Card transaction', programmes=[MILES], extra_quotes=('We will charge a spending rewards switching fee of HKD50',))
        earning(MOX, 'earning-miles-plus', '所有消费（亚洲万里通，Mox+）', 5, 'HKD-per-mile', '持有 Mox+ 的亚洲万里通模式每 HK$5 得 1 里。', 'With Mox+ in Asia Miles mode, one mile per HK$5.',
                'mox-credit-page', 'you can receive 2% CashBack or HKD5 = 1 Asia Mile', programmes=[MILES])


    # --- Hang Seng enJoy ---
    if 'hase' in parts:
        fee(HASE, 'primary', 0, 'hase-enjoy-page', 'Enjoy perpetual annual fee waiver for both principal and supplementary cardholders.', '发卡行公布主卡和附属卡永久免年费；未公布豁免前的标准年费。', 'The issuer publishes a perpetual annual fee waiver for principal and supplementary cards; the standard fee before the waiver is not stated on the page.')
        ftf(HASE, 'hase-kfs', 'Foreign Currency Conversion Fee 1.95% of every transaction effected in a currency other than Hong Kong Dollar', 1.95,
            '恒生信用卡 KFS 的通用条款：非港元交易每笔 1.95%（该表未单列 enJoy，银联卡和美元金卡除外）。', 'Generic Hang Seng credit card KFS: 1.95% of every non-Hong Kong dollar transaction (UnionPay and USD Gold cards differ; enJoy is not listed on its own).')
        earning(HASE, 'earning-yuu', '指定商户 yuu 积分（最高 4 倍）', 2, 'cashback-percent', '指定商户最高 4 倍 yuu 积分，相当于 2% 回赠（200 yuu 积分 = HK$1）；其他消费的基本比例和上限页面未写，未核实。', 'Up to 4X yuu Points at designated merchants, equal to a 2% rebate (200 yuu Points = HK$1). The base rate elsewhere and any cap are not on the page and are unverified.',
                'hase-enjoy-page', 'Earn up to 4× yuu Points year-round (equivalent to 2% rebate)', currency=('yuu Points', 'Redeem your yuu Points as cash (200 yuu Points = HKD1)'))


    # --- Citi PremierMiles (HK) ---
    products_by_id = {p['id']: p for p in products['products']}
    new_programmes, new_ids = [], set()
    if 'citi' in parts:
        fee(CITI, 'primary', 1800, 'citi-kfs', 'HK$1,800 HK$900', '收费表把 PremierMiles 与 Cash Back、Rewards 等卡同列：主卡 HK$1,800，附属卡 HK$900；豁免条件未写。', 'The fee schedule lists PremierMiles with Cash Back, Rewards and other cards at HK$1,800 principal and HK$900 supplementary; no waiver terms are given.')
        fee(CITI, 'additional', 900, 'citi-kfs', 'HK$1,800 HK$900', '同一行：附属卡 HK$900。', 'Same row: HK$900 for a supplementary card.')
        ftf(CITI, 'citi-kfs', '1.95% of every transaction effected in a currency other than Hong Kong dollars', 1.95, '收费表：所有 Citi 信用卡非港元交易每笔 1.95%。', 'Fee schedule: 1.95% of every transaction in a currency other than Hong Kong dollars on all Citi credit cards.')
        earning(CITI, 'earning-local', '港币基本积分', 8, 'HKD-per-mile', '本地消费每 HK$8 得 1 里（12 分）；不计入的交易类别见条款。', 'Local spend earns 1 mile (12 points) per HK$8; excluded transaction types are in the terms.',
                'citi-pm-page', '12 Points (1 mile) per HK$8 local transaction posted', programmes=[CITI_HK])
        earning(CITI, 'earning-overseas', '外币基本积分', 4, 'HKD-per-mile', '海外和外币网上消费每 HK$4 得 1 里；以港币、人民币或澳门元结算的不算外币。', 'Overseas and online foreign-currency spend earns 1 mile per HK$4; spend settled in HKD, RMB or MOP does not count as foreign currency.',
                'citi-pm-page', '12 Points (1mile) per HK$4 (or equivalent foreign currency) for all eligible overseas and online foreign currency transactions', programmes=[CITI_HK])
        earning(CITI, 'earning-overseas-20k', '外币消费（月签满 HK$20,000）', 3, 'HKD-per-mile', '同一账单周期合资格消费（本地加海外）满 HK$20,000 时，海外和外币网上消费每 HK$3 得 1 里。', 'When eligible spend (local plus overseas) reaches HK$20,000 in one statement cycle, overseas and online foreign-currency spend earns 1 mile per HK$3.',
                'citi-pm-page', '12 Points (1 mile) per HK$3 (or equivalent foreign currency) overseas and online foreign currency transactions posted', programmes=[CITI_HK])
        rule(CITI, 'lounge', 'benefit', 'lounge', ['airport'], [], txt('机场贵宾室', 'Airport lounge access'),
             txt('主卡和附属卡每人每年最多 12 次免费使用指定 Plaza Premium Lounge，每次需在到访后 30 天内签账 HK$5,000。', 'Principal and supplementary cardholders each get up to 12 complimentary visits a calendar year to selected Plaza Premium lounges, each needing HK$5,000 of spending within 30 days after the visit.'),
             'citi-pm-page', 'each enjoy 12 complimentary visits to selected Plaza Premium Lounges in a calendar year',
             {'category': 'lounge', 'period': 'calendar-year', 'amount': None, 'currency': None, 'requiresEnrollment': None},
             original=('en-HK', 'Airport lounge access', 'Up to 12 visits a calendar year, each needing HK$5,000 of spending within 30 days after the visit.'),
             facets={'form': 'access', 'unlock': {'type': 'unknown'}, 'quota': {'uses': 12, 'period': 'calendar-year'}}, extra_quotes=('HK$5,000 per lounge access within 30 days after the date of the lounge access',))

        # Citi HK points: a programme of its own, never the US ThankYou points.
        new_programmes = [(CITI_HK, 'Citi ThankYou Points (Hong Kong)', 'reward-currency', ['Citi ThankYou Rewards 香港', '花旗 ThankYou 积分']),
                          ('programme.thai-royal-orchid-plus', 'Thai Airways Royal Orchid Plus', 'airline', [])]
        for pid_, name, kind_, aliases in new_programmes:
            if not any(e['id'] == pid_ for e in entities['programmes']):
                entities['programmes'].append({'id': pid_, 'name': name, 'kind': kind_, 'aliases': aliases})
                new_ids.add(pid_)
                logos['brands'].append({'id': pid_.split('.', 1)[1], 'name': name, 'category': 'airline' if kind_ == 'airline' else 'reward', 'programmeIds': [pid_], 'titleTokens': [], 'textTokens': [], 'termsUrl': None, 'finding': 'Not checked; no mark is shipped.', 'checkedAt': CHECKED, 'status': 'unapproved', 'approval': None, 'terms': 'unverified', 'logo': None, 'source': None})
        t_summary = txt('Citi 产品页列出本伙伴：12 分换 1 里或 1 点，最低 18,000 分且为 18,000 的倍数，每次转点收 HK$200 手续费；1 至 14 个工作日到账。不授予精英会籍。',
                        'The Citi product page lists this partner: 12 points per mile or hotel point, minimum 18,000 and in multiples of 18,000, HK$200 handling fee per transfer, 1 to 14 working days. Grants no elite status.')
        t_steps = ['转点前在银行转点页核对当前比例、最低数量和费用。', '转点通常不可撤销，由你自己决定和确认；知识库不代办，也不代表你的账号已关联。']
        assert all(s in tr['en-US'] and s in tr['zh-TW'] for s in t_steps), 'transfer step texts must already exist'
        need('citi-pm-page', '12 Points = 1 Airline Mile / Hotel Points')
        need('citi-pm-page', 'HK$200 will be charged per redemption Points Transfer redemption with a minimum conversion unit of 18,000 Points')
        need('citi-pm-page', 'The minimum Points conversion amount is 18,000 Points and each Point conversion amount should be in multiples of 18,000')
        for to, listed in TRANSFER_PARTNERS:
            need('citi-pm-page', listed)
            name = next(e['name'] for e in entities['programmes'] if e['id'] == to)
            rules.append({
                'id': f'rule.{CITI_HK}.transfer-{to.split(".", 1)[1]}', 'revision': 1, 'revisionId': f'rule.{CITI_HK}.transfer-{to.split(".", 1)[1]}@{CHECKED}.1', 'supersedes': None, 'status': 'published',
                'kind': 'transfer-relationship', 'productIds': [CITI], 'market': {'country': 'HK', 'issuer': 'Citi HK'}, 'category': 'transfer', 'scenarioIds': ['reward-redemption'], 'programmeIds': [CITI_HK, to],
                'content': {'title': txt(name, name), 'summary': t_summary, 'sourceText': '12 Points = 1 Airline Mile / Hotel Points', 'howToUse': t_steps},
                'terms': {'relationship': 'transfer-only', 'fromProgrammeId': CITI_HK, 'toProgrammeId': to, 'ratio': None, 'minimumPoints': 18000, 'incrementPoints': 18000, 'maximumPoints': None,
                          'estimatedTime': None, 'fees': [], 'final': None, 'appliesTo': 'linked-products', 'grantsEliteStatus': False, 'accountLinked': None},
                'transferRate': {'rate': {'from': 12, 'to': 1}, 'condition': None, 'statement': None},
                'validity': dict(NONE), 'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': t_summary},
                'evidence': {'sourceIds': ['citi-pm-page'], 'checkedAt': CHECKED, 'verification': 'official-summary', 'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False, 'rawRef': raw_ref('citi-pm-page')},
                'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'}, 'personalState': 'not-in-public-knowledge'})
        products_by_id[CITI]['transferProgrammeId'] = CITI_HK
        products_by_id[CITI]['rewardPrograms'] = ['Citi ThankYou Points (Hong Kong)']
        products_by_id[CITI]['rewardSource'] = {'url': SOURCES['citi-pm-page'][2], 'checkedAt': CHECKED}
        overrides.append({'id': CITI, 'transferProgrammeId': CITI_HK, 'rewardPrograms': ['Citi ThankYou Points (Hong Kong)'], 'rewardSource': {'url': SOURCES['citi-pm-page'][2], 'checkedAt': CHECKED}})


    for label, (clauses, icon) in NEW_LABELS.items():
        if any(r['terms'].get('spendCategory') == label for r in rules if r['id'].split('.')[1] in (INF, SIG, MOX, HASE, CITI)):
            categories['spendCategories'][label] = clauses
            logos['earningLabels'].setdefault(label, icon)
    if missing:
        raise SystemExit('Quotes not in the saved issuer pages:\n' + '\n'.join(missing))
    if args.check:
        print('checked; nothing written')
        return

    for sid, (_, _, url, zh, en) in SOURCES.items():
        if PART_OF[sid] not in parts:
            continue
        sources.append({'id': sid, 'url': url, 'title': txt(zh, en), 'checkedAt': CHECKED, 'authority': 'official'})
    gaps = {
        INF: ['Cheers 10 倍积分是 2026-12-31 止的推广，不是长期规则，已带有效期；宠物消费没有对应的消费类别，未参与比较。', '年费豁免条件、保险、酒店和餐饮优惠（推广）未核实。'],
        SIG: ['Cheers 8 倍积分是 2026-12-31 止的推广，已带有效期；没有贵宾室、保险优惠。', '年费豁免条件未核实。'],
        MOX: ['Mox+ 的开通条件页面未写；现金回赠与亚洲万里通模式二选一。', '产品页写亚洲万里通模式 0% 外币手续费，与 KFS（2025-11）的 1.95% 不一致，按 KFS 记 1.95%，0% 未录入。'],
        HASE: ['一般消费的基本 yuu 积分比例和指定商户上限未读到，该卡因此没有可比较的基本赚取规则。', '豁免前的标准年费、保险和贵宾室未读到。'],
        CITI: ['年费豁免条件、免费旅游保险金额明细（页面有，未录入）和欢迎礼遇（推广）未录入。', '泰国皇家兰花 Royal Orchid Plus 已记录；转点伙伴名单随时可能变化。'],
    }
    part_of_card = {INF: 'boc', SIG: 'boc', MOX: 'mox', HASE: 'hase', CITI: 'citi'}
    for pid, notes in gaps.items():
        if part_of_card[pid] not in parts:
            continue
        manifest['profileProductIds'].append(pid)
        manifest['profileMetadata'][pid] = {'checkedAt': CHECKED, 'coverage': 'issuer-page-summary', 'market': {'issuer': products_by_id[pid]['bank'], 'country': 'HK'}, 'communitySourceIds': [], 'changeNotes': [],
                                            'knowledgeGaps': [txt(n, n) for n in notes] + [txt('个人登记、使用进度及完整保障细则尚未核实。', 'Personal enrollment, usage and full insurance terms remain unverified.')], 'feeNotes': None}
        patch = {'checkedAt': CHECKED}
        products_by_id[pid].update(patch)
    for pid in CNCBI:
        manifest['profileMetadata'][pid] = {'checkedAt': CHECKED, 'coverage': 'not-read', 'market': {'issuer': 'CNCBI', 'country': 'HK'}, 'communitySourceIds': [], 'changeNotes': [],
                                            'knowledgeGaps': [txt('信银国际的发卡行页面在 2026-12-24 拒绝请求（HTTP 567），费用、赚取和福利一项都未读到，不记录任何数字。', 'The CNCBI page refused the request on 2026-12-24 (HTTP 567), so no fee, earning or benefit was read and no figure is recorded. URL: https://www.cncbinternational.com/personal/credit-cards/en/index.jsp')], 'feeNotes': None}
        manifest['profileProductIds'].append(pid)
    manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.hk-first-cards'
    manifest['asOf'] = CHECKED
    for key, data, path, indent in (('rules', rules, base / 'rules.json', 2), ('sources', sources, base / 'sources.json', 2), ('manifest', manifest, base / 'manifest.json', 2),
                                     ('entities', entities, base / 'entities.json', 2), ('products', products, root / 'src/data/card-products.json', 2),
                                     ('overrides', overrides, root / 'src/data/card-product-overrides.json', 2),                                      ('logos', logos, root / 'src/data/logos.json', 1)):
        write(path, data, indent)
    # earning-categories.json keeps its compact one-line-per-label layout: add only the new labels as text.
    cat_path = root / 'src/data/earning-categories.json'
    cat_text = cat_path.read_text()
    original = json.loads(cat_text)
    new_lines = [f'  {json.dumps(k, ensure_ascii=False)}:{json.dumps(v, ensure_ascii=False, separators=(",", ":"))}'
                 for k, v in categories['spendCategories'].items() if k not in original['spendCategories']]
    if new_lines:
        marker = '\n }\n}'
        assert cat_text.rstrip().endswith(marker)
        head = cat_text.rstrip()[:-len(marker)]
        cat_path.write_text(head + ',\n' + ',\n'.join(new_lines) + marker + '\n')
    i18n_catalog.save(root, tr, 'knowledge')
    assets = root / 'public/ASSET-SOURCES.md'
    lines = assets.read_text().split('\n')
    at = next(i for i, line in enumerate(lines) if line.startswith('| The Leading Hotels of the World Leaders Club |'))
    rows = [f'| {name} | unverified | null | null | not located | Not checked; no mark is shipped. |' for pid_, name, _, _ in new_programmes if pid_ in new_ids]
    assets.write_text('\n'.join(lines[:at + 1] + rows + lines[at + 1:]))
    print('rules', len(rules), 'sources', len(sources))


if __name__ == '__main__':
    main()
