#!/usr/bin/env python3
"""Hong Kong benefit structures (#1247): registration, quotas, sub-limits, single-transaction minimums.

Runs once and offline. Sources read signed out on 2026-12-22 (public issuer pages, quotes copied verbatim):
Amex HK Platinum campaign page, Two-For-One page, Accelerator page, HSBC Pulse and Visa Signature product pages.

- Platinum Vacation Credits: one rule per hotel group sharing facets.groupId (HK$1,500 each, calendar year, registration,
  single net transaction of HK$5,000, basic card only, 2026-07-30 to 2027-12-31). The combined HK$4,500 rule is withdrawn.
- Two-For-One dining: a quota of 2 reservations per calendar month, booked in the Amex Experiences App.
- Accelerator and Explorer local bonus: enrollment window, per-quarter cap, validity, basic card only.
- HSBC Visa Signature +1.2%: depends on the user's Red Hot Rewards category. HSBC Pulse FX waiver: CNY and MOP only.
"""
import copy
import json
from datetime import date, timedelta
from pathlib import Path

CHECKED = '2026-12-22'
REVIEW_AFTER = (date.fromisoformat(CHECKED) + timedelta(days=90)).isoformat()
base = Path(__file__).resolve().parents[1] / 'src/data/knowledge'
load = lambda n: json.loads((base / n).read_text())
write = lambda n, d: (base / n).write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources, manifest = load('rules.json'), load('sources.json'), load('manifest.json')
if any(r['id'].endswith('.vacation-peninsula') for r in rules):
    raise SystemExit('already applied')

PLAT = 'amex-hk-hk-the-platinum-card'
latest = lambda rid: max((r for r in rules if r['id'] == rid), key=lambda r: r['revision'])
texts = {}  # zh-CN text -> English, for the app's language file


def bump(rid, **changes):
    """A new revision of rid: same content unless changed; every earlier quote is kept."""
    old = latest(rid)
    new = copy.deepcopy(old)
    n = old['revision'] + 1
    new.update(revision=n, revisionId=f'{rid}@{CHECKED}.{n}', supersedes=old['revisionId'])
    new['evidence']['checkedAt'] = CHECKED
    new['review'] = {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'}
    return new


def words(r, zh_title, zh, en_title, en, how_en, quotes, source_ids):
    r['content'].update(title=zh_title, summary=zh, howToUse=['先核对卡种、地区及当前官方条款。', zh, '再核对个人资格、登记和剩余额度；知识库不代办操作。'])
    for q in quotes:
        if q not in r['original']['quotes']:
            r['original']['quotes'].append(q)
    r['original'].update(title=en_title, summary=en, howToUse=[how_en])
    r['conditions']['unparsedText'] = zh
    r['evidence']['sourceIds'] = list(dict.fromkeys(r['evidence']['sourceIds'] + source_ids))
    texts[zh_title], texts[zh] = en_title, en


S_CAMP, S_ACC, S_TFO = 'platinum-hk-campaign', 'platinum-hk-accelerator', 'amex-hk-two-for-one'
AMEX = 'https://www.americanexpress.com/'
for s in sources:
    if s['id'] in (S_CAMP, S_ACC, 'hsbc-pulse', 'hsbc-signature'):
        s['checkedAt'] = CHECKED
sources.append({'id': S_TFO, 'url': AMEX + 'en-hk/benefits/the-platinum-card/dining/two-for-one/index.html', 'title': 'Amex HK · Two-For-One Dining Experience',
                'checkedAt': CHECKED, 'authority': 'official'})
q = lambda sid, text: {'sourceId': sid, 'text': text}

# 1. Vacation Credits: one rule per hotel group.
Q_REG = q(S_CAMP, 'Eligible Basic Platinum Cardmembers must register separately for each offer via the Amex HK App, then use the registered Card for a single eligible net transaction of at least HK$5,000 with each hotel group to receive HK$1,500 per group, up to HK$4,500 per calendar year.')
Q_FRONT = q(S_CAMP, 'For Mandarin Oriental and The Peninsula Hotels, pay for the room stay in person at the front desk of a participating hotel; online prepayments and hotel restaurant spending do not qualify.')
Q_CLUB = q(S_CAMP, 'For Club Med, book and pay through its Hong Kong website.')
Q_RUNS = q(S_CAMP, 'The offer runs from 30 July 2026 to 31 December 2027; the 2026 redemption period starts on 30 July.')
Q_SUPP = q(S_CAMP, 'Supplementary Cardmembers are not eligible.')
GROUPS = [
    ('vacation-peninsula', '半岛酒店', 'The Peninsula Hotels', ['front-desk'], [Q_REG, Q_FRONT, Q_SUPP, Q_RUNS],
     '须在半岛酒店前台亲自支付住宿费，网上预付和酒店餐厅消费不算', 'pay for the room stay in person at the front desk; online prepayments and hotel restaurant spending do not count'),
    ('vacation-mandarin-oriental', '文华东方酒店', 'Mandarin Oriental Hotels', ['front-desk'], [Q_REG, Q_FRONT, Q_SUPP, Q_RUNS],
     '须在文华东方酒店前台亲自支付住宿费，网上预付和酒店餐厅消费不算', 'pay for the room stay in person at the front desk; online prepayments and hotel restaurant spending do not count'),
    ('vacation-club-med', 'Club Med', 'Club Med', ['direct'], [Q_REG, Q_CLUB, Q_SUPP, Q_RUNS],
     '须在 Club Med 香港网站预订并付款', 'book and pay through its Hong Kong website'),
]
old = latest(f'rule.{PLAT}.vacation')
first_id = None
for slug, zh_name, en_name, channels, quotes, zh_how, en_how in GROUPS:
    rid = f'rule.{PLAT}.{slug}'
    first_id = first_id or rid
    r = copy.deepcopy(old)
    r.update(id=rid, revision=1, revisionId=f'{rid}@{CHECKED}.1', supersedes=None, status='published')
    r['original'] = {'lang': 'en-HK', 'quotes': [], 'howToUse': ['x']}
    zh = (f'{zh_name}：每个日历年抵 1500 港币账单抵扣，每个集团各一份。须先在 Amex HK App 为该项优惠单独登记，再用已登记的主卡在该集团单笔净消费满 5000 港币；'
          f'{zh_how}；附属卡不适用；优惠期 2026-07-30 至 2027-12-31。适用门店、除外项仍需逐项核对。')
    en = (f'HK$1,500 statement credit per calendar year at {en_name}, one credit per hotel group. Register for this offer separately in the Amex HK App, then use the registered '
          f'Basic Card for a single net transaction of at least HK$5,000 with the group; {en_how}. Supplementary cards are not eligible; offer period 30 July 2026 to 31 December 2027.')
    words(r, f'白金度假抵扣：{zh_name}', zh, f'Platinum Vacation Credit: {en_name}', en,
          'Register in the Amex HK App for this group first, then make one net transaction of HK$5,000 or more.', quotes, [S_CAMP])
    r['terms'] = {'category': 'credit', 'period': 'calendar-year', 'amount': 1500, 'currency': 'HKD', 'requiresEnrollment': True}
    r['validity'] = {'effectiveFrom': '2026-07-30', 'effectiveThrough': '2027-12-31', 'enrollBy': None}
    r['facets'] = {'form': 'statement-credit', 'unlock': {'type': 'enrollment', 'window': '2026-07-30/2027-12-31'},
                   'scope': {'channels': channels, 'cardholders': 'basic-only', 'minSingleTransaction': {'amount': 5000, 'currency': 'HKD'}},
                   'groupId': 'amex-hk-platinum-vacation-credit'}
    r['evidence'].update(sourceIds=[S_CAMP], checkedAt=CHECKED)
    r['review'] = {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'}
    rules.append(r)

gone = bump(f'rule.{PLAT}.vacation')
gone['status'] = 'withdrawn'
gone['terms']['replacedByRuleId'] = first_id
rules.append(gone)

# 2. Two-For-One: a quota of uses, not a one-off promotion.
r = bump(f'rule.{PLAT}.dining')
words(r, '白金「买一送一」餐饮', '指定餐厅的买一送一晚市套餐：每个卡账户（主卡和附属卡合计）每月最多预订 2 次，每次免费一份指定晚市套餐，须通过 Amex Experiences App 订位；有不适用日期，具体名单见 App 内的 DiningCity 网站；优惠期至 2027-12-31。',
      '"Two-For-One" Dining Experience',
      'Buy-one-get-one special set dinner menus at designated local fine dining restaurants. Each card account (Basic and Supplementary together) can make up to 2 reservations a month, booked through the Amex Experiences App; blackout dates apply. Offer period to 31 December 2027.',
      'Book through the Amex Experiences App; check the blackout dates and the restaurant list there before you book.',
      [q(S_TFO, 'Each Eligible Card account (Basic and Supplementary Cards collectively considered as one account) can only enjoy a maximum of one (1) complimentary designated dinner menu per reservation, and can make up to two (2) reservations per month.'),
       q(S_TFO, 'Blackout dates apply, please refer to DiningCity website via the Amex Experiences App for more details on the blackout dates and for the full list of the Participating Merchants, which may change from time to time without prior notice.')], [S_TFO])
r['terms'].update(period='calendar-month', amount=None, currency=None)
r['validity'] = {'effectiveFrom': '2026-03-01', 'effectiveThrough': '2027-12-31', 'enrollBy': None}
r['facets'] = {'form': 'bogo', 'unlock': {'type': 'booking-channel'}, 'scope': {'channels': ['issuer-app-booking'], 'cardholders': 'all-cards-share-cap'},
               'quota': {'uses': 2, 'period': 'calendar-month'}}
rules.append(r)

# 3. Accelerator and Explorer local bonus: enrollment, caps and validity as fields.
r = bump(f'rule.{PLAT}.accelerator')
r['terms']['spendCap'] = {'amount': 15000, 'currency': 'HKD', 'period': 'calendar-quarter'}
r['validity'] = {'effectiveFrom': '2026-07-01', 'effectiveThrough': '2027-12-31', 'enrollBy': None}
r['facets']['unlock'] = {'type': 'enrollment', 'window': '2026-07-01/2027-12-31'}
r['facets']['scope'] = {'cardholders': 'basic-only'}
r['original']['quotes'].append(q(S_ACC, 'Eligible Cardmembers who registered on or before June 30, 2026 must register again from July 1, 2026.'))
rules.append(r)
r = bump('rule.amex-hk-hk-american-express-explorer-credit-card.local-bonus')
r['facets']['unlock'] = {'type': 'enrollment', 'window': '2026-07-02/2026-12-31'}
rules.append(r)

# 4. HSBC: a choice, and a currency scope.
r = bump('rule.hsbc-hk-hk-hsbc-visa-signature-card.extra-rc')
r['facets']['requiresChoice'] = {'what': 'category', 'frequency': 'unknown'}
rules.append(r)
r = bump('rule.hsbc-hk-hk-pulse-dual-currency-diamond.fx')
r['original']['quotes'].append(q('hsbc-pulse', 'Save the 1.95% transaction fee for transactions in Renminbi and Macau Pacata.'))
r['facets']['scope'] = {'basis': 'currency', 'currencies': ['CNY', 'MOP']}
rules.append(r)

manifest['asOf'] = CHECKED
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.hk-benefit-structures'
T = dict(zip('环饮扣账单额没结为礼须间记网页宝经预订属于计约决费与厅过钱张这现亲发会称请钟东场种币卖废参并门电后单户级门', '環飲扣賬單額沒結為禮須間記網頁寶經預訂屬於計約決費與廳過錢張這現親發會稱請鐘東場種幣賣廢參並門電後單戶級門'))
i18n_path = base.parents[1] / 'i18n/knowledge-rules.json'
i18n = json.loads(i18n_path.read_text())
for zh, en in texts.items():
    i18n['en-US'][zh], i18n['zh-TW'][zh] = en, ''.join(T.get(c, c) for c in zh)
i18n_path.write_text(json.dumps(i18n, ensure_ascii=False, indent=2) + '\n')
write('rules.json', rules)
write('sources.json', sources)
write('manifest.json', manifest)
print('ok')
