#!/usr/bin/env python3
"""HK statement credits from the issuer pages (#1240, part of #1239), pages fetched 2026-12-18.

Runs once and offline. Source: the card reservoir record of each HK card (public, signed-out issuer pages saved
by ~/.cardybara/reservoir/fetch.py on 2026-12-18; the reservoir itself stays on the maintainer's machine). No browser,
no login. Quotes are one sentence each. Knowledge is bitemporal, so a changed rule is a new revision that supersedes
the old one; new rules start at revision 1.

Changes:
- The Platinum Card (Amex HK): new Local and Abroad Dining Credit rules (HK$1,000 each); Platinum Vacation Credits
  gets its cycle (calendar year), the HK$1,500-per-hotel-group split, its end date and a second quote; Fine Hotels +
  Resorts and The Hotel Collection get the US$100 experience credit amount the product page states.
- American Express Peninsula Platinum Card: new Vacation Credit and Local / Overseas Dining Credit rules.
Everything else in the 30 HK cards: the saved pages state no statement credit beyond welcome offers (see the PR).
"""
import copy
import json
from datetime import date, timedelta
from pathlib import Path

CHECKED = '2026-12-18'
REVIEW_AFTER = (date.fromisoformat(CHECKED) + timedelta(days=90)).isoformat()
base = Path(__file__).resolve().parents[1] / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources = load(base / 'rules.json'), load(base / 'sources.json')

PLAT = 'amex-hk-hk-the-platinum-card'
PENI = 'amex-hk-hk-american-express-peninsula-platinum-card'
S_CAMPAIGN, S_PENI = 'platinum-hk-campaign', 'peninsula-platinum-hk'
NEW_SOURCES = [
    {'id': S_CAMPAIGN, 'url': 'https://www.americanexpress.com/en-hk/campaigns/platinum-card/',
     'title': 'Amex HK · The Platinum Card 活动页（餐饮与度假抵扣）', 'checkedAt': CHECKED, 'authority': 'official'},
    {'id': S_PENI, 'url': 'https://www.americanexpress.com/hk/en/charge-cards/peninsula-platinum-card/',
     'title': 'Amex HK · American Express Peninsula Platinum Card', 'checkedAt': CHECKED, 'authority': 'official'},
]
for s in NEW_SOURCES:
    if not any(x['id'] == s['id'] for x in sources):
        sources.append(s)


def stamp(r):
    r['evidence']['checkedAt'] = CHECKED
    r['review'] = {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'}


def new_rule(pid, key, scenario, title, zh, en, howto_zh, howto_en, quotes, terms, source_ids, through=None):
    r = {
        'id': f'rule.{pid}.{key}', 'revision': 1, 'revisionId': f'rule.{pid}.{key}@{CHECKED}.1', 'supersedes': None,
        'status': 'published', 'kind': 'benefit', 'productIds': [pid],
        'market': {'issuer': 'Amex HK', 'country': 'HK'}, 'category': 'credit', 'scenarioIds': [scenario],
        'programmeIds': [],
        'content': {'title': title[0], 'summary': zh, 'howToUse': ['先核对卡种、地区及当前官方条款。', howto_zh,
                    '再核对个人资格、登记和剩余额度；知识库不代办操作。'], 'translatedFrom': 'en-HK'},
        'original': {'lang': 'en-HK', 'title': title[1], 'summary': en, 'howToUse': [howto_en],
                     'quotes': [{'sourceId': s, 'text': t} for s, t in quotes]},
        'terms': terms,
        'validity': {'effectiveFrom': None, 'effectiveThrough': through, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': zh},
        'evidence': {'sourceIds': source_ids, 'checkedAt': CHECKED, 'verification': 'official-summary',
                     'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    }
    return r


def credit_terms(period):
    return {'category': 'credit', 'period': period, 'amount': 1000, 'currency': 'HKD'}


added, replaced = [], {}

# ---- The Platinum Card: dining credits
DINING_ZH = '官网写明本地餐饮最高 {a} 港币、海外餐饮最高 {a} 港币的账单抵扣，需一次性登记；页面只写“全年”，没写按日历年还是卡年，故周期记为未写明。'
for key, zh_name, en_name, quote, how in [
    ('dining-credit-local', ('环球餐饮抵扣：本地', 'Global Dining Credit: local'), None,
     'Up to HK$1,000 year-round statement credit for local dining', '本地'),
    ('dining-credit-abroad', ('环球餐饮抵扣：海外', 'Global Dining Credit: abroad'), None,
     'Up to HK$1,000 year-round statement credit for abroad dining', '海外'),
]:
    where_en = 'local' if how == '本地' else 'abroad'
    added.append(new_rule(
        PLAT, key, 'dining', zh_name,
        f'官网写明{how}餐饮最高 1000 港币的账单抵扣，需一次性登记；页面只写“全年”，没写按日历年还是卡年，故周期记为未写明。'
        '当前推广期内每个兑换期（1–6 月、7–12 月）最多先抵 500 港币。',
        f'Up to HK$1,000 statement credit for {where_en} dining at participating restaurants, year-round; one-time enrollment is required. '
        'The page does not say whether the year is the calendar or card year. A current promotion credits up to HK$500 per half-year redemption period.',
        f'先登记，再在参与的{how}餐厅用卡消费；核对参与餐厅名单。',
        f'Enroll once, then pay at participating {where_en} restaurants; check the restaurant list.',
        [(S_CAMPAIGN if False else 'platinum-hk', quote), (S_CAMPAIGN, 'One-time enrollment is required for both Local and Abroad Dining Credit.')],
        credit_terms(None), ['platinum-hk', S_CAMPAIGN]))

# ---- The Platinum Card: vacation credit revision, FHR / THC amounts
for old in rules:
    if old['id'] == f'rule.{PLAT}.vacation':
        r = copy.deepcopy(old)
        r['revision'], r['revisionId'], r['supersedes'] = 2, f'{old["id"]}@{CHECKED}.2', old['revisionId']
        zh = ('官网公布最高 4500 港币账单抵扣，按日历年计：需先在 Amex HK App 分别登记，在半岛、文华东方、Club Med 三个酒店集团各单笔净消费满 5000 港币，'
              '每个集团抵 1500 港币；附属卡不适用；优惠至 2027-12-31。适用门店、除外项仍需逐项核对。')
        r['content']['summary'] = zh
        r['content']['howToUse'][1] = zh
        r['original']['summary'] = ('Up to HK$4,500 a calendar year in statement credits: HK$1,500 from each of The Peninsula Hotels, Mandarin Oriental '
                                    'Hotels and Club Med, for a single eligible net transaction of HK$5,000 or more, after registering in the Amex HK App. '
                                    'Supplementary cards are not eligible; valid to 31 December 2027.')
        r['original']['quotes'].append({'sourceId': S_CAMPAIGN, 'text': 'Enjoy a HK$1,500 statement credit with each Participating Merchant, with a total of up to HK$4,500 statement credit year-round.'})
        r['terms'] = {'category': 'credit', 'period': 'calendar-year', 'amount': 4500, 'currency': 'HKD'}
        r['validity']['effectiveThrough'] = '2027-12-31'
        r['conditions']['unparsedText'] = zh
        r['evidence']['sourceIds'] = ['platinum-hk', S_CAMPAIGN]
        stamp(r)
        replaced[old['revisionId']] = r
    if old['id'] in (f'rule.{PLAT}.fhr', f'rule.{PLAT}.thc') and old['revision'] == 1:
        r = copy.deepcopy(old)
        r['revision'], r['revisionId'], r['supersedes'] = 2, f'{old["id"]}@{CHECKED}.2', old['revisionId']
        r['terms']['amount'], r['terms']['currency'] = 100, 'USD'
        fhr = old['id'].endswith('.fhr')
        r['content']['summary'] = ('经美国运通旅行网预订，早餐、延迟退房和最高 100 美元的餐饮或水疗体验额度按酒店及订单条款；额度不是现金回赠。' if fhr
                                   else '参与酒店至少连续两晚，最高 100 美元的餐饮或水疗体验额度，升级视房态及条款。')
        r['content']['howToUse'][1] = r['content']['summary']
        r['conditions']['unparsedText'] = r['content']['summary']
        if fhr:
            r['original']['summary'] = 'Complimentary benefits including up to US$100 experience credit for food and beverage or spa when you book Fine Hotels + Resorts through American Express Travel Online; benefits depend on the hotel and booking and are not cash back.'
            r['original']['quotes'].append({'sourceId': 'platinum-hk', 'text': 'Up to US$100 experience credit to use towards food and beverage or spa'})
        else:
            r['original']['quotes'][0]['text'] = r['original']['quotes'][0]['text']
        stamp(r)
        replaced[old['revisionId']] = r

# ---- Peninsula Platinum
added.append(new_rule(
    PENI, 'vacation-credit', 'hotel-stay', ('白金度假抵扣', 'Platinum Vacation Credit'),
    '官网写明每个日历年最高 4500 港币账单抵扣，用于半岛酒店、文华东方酒店和 Club Med；页面脚注（登记、单笔门槛、除外项）未读到，不显示成可用现金。',
    'Up to HK$4,500 statement credit per calendar year at The Peninsula Hotels, Mandarin Oriental Hotels and Club Med; the footnote terms were not readable.',
    '核对指定酒店集团与预订条件；这是账单抵扣，不是可随意花的现金。',
    'Check the hotel groups and booking conditions; this is a statement credit, not cash.',
    [(S_PENI, 'Enjoy up to HK$4,500 statement credit'), (S_PENI, 'per calendar year at The Peninsula Hotels, Mandarin Oriental Hotels and Club Med.')],
    {'category': 'credit', 'period': 'calendar-year', 'amount': 4500, 'currency': 'HKD'}, [S_PENI]))
for key, zh_name, en_name, how, where_en, quote in [
    ('dining-credit-local', '环球餐饮抵扣：本地', 'Global Dining Credit: local', '本地', 'local', 'Up to HK$1,000 statement credit for local dining annually'),
    ('dining-credit-overseas', '环球餐饮抵扣：海外', 'Global Dining Credit: overseas', '海外', 'overseas', 'Up to HK$1,000 statement credit for overseas dining annually'),
]:
    added.append(new_rule(
        PENI, key, 'dining', (zh_name, en_name),
        f'官网写明{how}餐饮每年最高 1000 港币账单抵扣；页面只写“每年”，没写按日历年还是卡年，登记要求页面未写。',
        f'Up to HK$1,000 statement credit for {where_en} dining annually; the page does not say calendar or card year or the enrollment steps.',
        f'核对参与餐厅与登记要求后再使用。', 'Check the participating restaurants and enrollment requirements before relying on it.',
        [(S_PENI, quote)], credit_terms(None), [S_PENI]))

out = []
for r in rules:
    out.append(r)
    if r['revisionId'] in replaced:
        out.append(replaced[r['revisionId']])
    if r['id'] == f'rule.{PLAT}.vacation' and r['revision'] == 1:
        out.extend(a for a in added if a['productIds'] == [PLAT])
out.extend(a for a in added if a['productIds'] == [PENI])
write(base / 'rules.json', out)
write(base / 'sources.json', sources)
print(f'new rules {len(added)}, new revisions {len(replaced)}')
