#!/usr/bin/env python3
"""Re-source the four rules #1204 left unrenewed (#1212), checked 2026-12-20.

Runs once and offline. Method: signed-out WebFetch of public issuer and co-brand partner pages and PDFs only (no
browser, no login, no forms). WebSearch was used only to find URLs.

- channel-1: the redeem page is still gone; the public mileage programme page replaces it. It describes conversion in
  Reward+ and a mailed form for some programmes, so the old "web entry" wording is withdrawn.
- channel-4: the Reward+ terms (PDF) state where Pay with RC records, RewardCash records and offer registrations show.
- partner-fees: the Bank of America product page states the waiver; Alaska's announcement states that surcharges and
  taxes still apply.
- HK Pulse mobile: the two promotion terms (PDF) give one dated revision for 2026-07-01 to 2026-12-31 (no
  registration) and one for 2027 (registration, monthly minimum spend and cap).

The manifest day is left alone, as in #1204; the revisions show once the next snapshot day passes their check date.
"""
import copy
import json
from datetime import date, timedelta
from pathlib import Path

CHECKED = '2026-12-20'
REVIEW_AFTER = (date.fromisoformat(CHECKED) + timedelta(days=90)).isoformat()
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources = (load(base / n) for n in ('rules.json', 'sources.json'))
i18n_path = root / 'src/i18n/knowledge-rules.json'
i18n = load(i18n_path)

SOURCES = [
    ('hsbc-mileage-programme', 'HSBC · 里数计划公开页面',
     'https://www.hsbc.com.hk/credit-cards/rewards/mileage-programme/'),
    ('hsbc-reward-plus-tncs', 'HSBC · Reward+ 条款及细则',
     'https://www.hsbc.com.hk/content/dam/hsbc/hk/docs/credit-cards/rewards/app/reward-plus-tncs.pdf'),
    ('boa-atmos-summit-product', 'BOA · Atmos Summit 产品页',
     'https://www.bankofamerica.com/credit-cards/products/alaska-airlines-infinite-credit-card/'),
    ('alaska-atmos-summit-announcement', 'Alaska Airlines · Atmos Summit 官方发布',
     'https://news.alaskaair.com/loyalty/alaska-airlines-and-bank-of-america-present-a-new-premium-credit-card/'),
    ('hsbc-pulse-srp-2026', 'HSBC · Pulse 钻石卡特别奖赏条款（2026年下半年）',
     'https://www.hsbc.com.hk/content/dam/hsbc/hk/docs/credit-cards/unionpay-dual-currency/diamond-card-terms-and-conditions.pdf'),
    ('hsbc-pulse-srp-2027', 'HSBC · Pulse 钻石卡特别奖赏条款（2027年）',
     'https://www.hsbc.com.hk/content/dam/hsbc/hk/docs/credit-cards/diamond/special-reward-terms-and-conditions.pdf'),
]
SOURCE_TEXT = [
    ('HSBC · Mileage Programme public page', 'HSBC · 里數計劃公開頁面'),
    ('HSBC · Reward+ terms and conditions', 'HSBC · Reward+ 條款及細則'),
    ('BOA · Atmos Summit product page', 'BOA · Atmos Summit 產品頁'),
    ('Alaska Airlines · Atmos Summit announcement', 'Alaska Airlines · Atmos Summit 官方發布'),
    ('HSBC · Pulse Diamond special reward terms (second half of 2026)', 'HSBC · Pulse 鑽石卡特別獎賞條款（2026年下半年）'),
    ('HSBC · Pulse Diamond special reward terms (2027)', 'HSBC · Pulse 鑽石卡特別獎賞條款（2027年）'),
]
TEXT = {}


def say(zh, en, tw):
    TEXT[zh] = (en, tw)
    return zh


for (sid, title, url), (en, tw) in zip(SOURCES, SOURCE_TEXT):
    say(title, en, tw)
    if not any(s['id'] == sid for s in sources):
        sources.append({'id': sid, 'title': title, 'url': url, 'checkedAt': CHECKED, 'authority': 'official'})


def latest(rule_id):
    return max((r for r in rules if r['id'] == rule_id), key=lambda r: r['revision'])


def revise(old):
    r = copy.deepcopy(old)
    r['revision'] = old['revision'] + 1
    r['revisionId'] = f"{old['id']}@{CHECKED}.{r['revision']}"
    r['supersedes'] = old['revisionId']
    r['evidence'].update(checkedAt=CHECKED)
    r['review'].update(checkedAt=CHECKED, reviewAfter=REVIEW_AFTER)
    rules.append(r)
    return r


def quote(source, text):
    return {'sourceId': source, 'text': text}


def set_text(r, title, summary, original):
    """title and summary are (zh-CN, en, zh-TW); the middle how-to step repeats the summary, as before."""
    zh_title, zh_summary = say(*title), say(*summary)
    r['content'].update(title=zh_title, summary=zh_summary, translatedFrom=original['lang'])
    r['content']['howToUse'] = [r['content']['howToUse'][0], zh_summary, r['content']['howToUse'][2]]
    r['conditions']['unparsedText'] = zh_summary
    r['original'] = original


# HSBC RewardCash mileage conversion
r = revise(latest('rule.hsbc-hk.rewardcash.channel-1'))
set_text(r,
         ('里数兑换入口（Reward+ 与表格）', 'Mileage conversion (Reward+ and forms)', '里數兌換入口（Reward+ 與表格）'),
         ('官网说明可在 Reward+ 把奖赏钱兑换为里数或积分；部分卡种和计划另有登记及邮寄表格。可兑换计划和比率按卡种区分。',
          'HSBC says RewardCash converts to miles or points in Reward+; some cards and programmes also have enrolment and mail-in forms. Programmes and rates depend on the card.',
          '官網說明可在 Reward+ 將獎賞錢兌換為里數或積分；部分卡種和計劃另有登記及郵寄表格。可兌換計劃和比率按卡種區分。'),
         {'lang': 'en-HK', 'title': 'Converting RewardCash to miles',
          'summary': 'Convert RewardCash to miles or points in the HSBC Reward+ app; some programmes also have mail-in forms.',
          'howToUse': ['Check the programmes and rate for your card before converting.'],
          'quotes': [quote('hsbc-mileage-programme', 'Turn your RewardCash into miles or points instantly for most programmes'),
                     quote('hsbc-mileage-programme', 'Complete a conversion form and submit it to us via mail.')]})
r['terms']['channel'] = 'app'
r['evidence']['sourceIds'] = ['hsbc-mileage-programme']

# Reward+ records
r = revise(latest('rule.hsbc-hk.rewardcash.channel-4'))
set_text(r,
         (r['content']['title'], 'Pay with RC / offer registration records', 'Pay with RC／活動登記記錄'),
         ('Reward+ 的账户页面显示 Pay with RC 扣款记录和最近12个月的奖赏钱赚取、兑换记录，已登记优惠在“Registered offers”查看；扣款也会反映在网上理财。',
          'Reward+ shows Pay with RC records and the last 12 months of RewardCash earned and redeemed under Account, and registrations under Registered offers; offsets also appear in internet banking.',
          'Reward+ 的帳戶頁面顯示 Pay with RC 扣款紀錄和最近12個月的獎賞錢賺取、兌換紀錄，已登記優惠於「Registered offers」查看；扣款亦會反映在網上理財。'),
         {'lang': 'en-HK', 'title': 'Pay with RC and offer registration records',
          'summary': 'Reward+ shows Pay with RC records, 12 months of RewardCash records and registered offers; offsets also appear in internet banking.',
          'howToUse': ['Check the record after paying with RewardCash; a confirmed instruction cannot be cancelled.'],
          'quotes': [quote('hsbc-reward-plus-tncs', 'the record will be displayed instantly in transaction history on the “Account” page of Reward+.'),
                     quote('hsbc-reward-plus-tncs', 'You can view your RewardCash earning and redemption records by using the "Account" function of Reward+. Records of the most recent 12 months will be shown.'),
                     quote('hsbc-reward-plus-tncs', 'Your data will be saved in the "Registered offers" section and you can view your registration records there.'),
                     quote('hsbc-reward-plus-tncs', 'it will also be quickly reflected in Mobile Banking App and PIB, as part of your credit card account information.')]})
r['evidence']['sourceIds'] = ['hsbc-reward-plus-tncs']

# Atmos Summit partner award booking fees: same facts, readable sources
r = revise(latest('rule.boa-us-atmos-rewards-summit-visa-infinite.partner-fees'))
r['evidence']['sourceIds'] = ['boa-atmos-summit-product', 'alaska-atmos-summit-announcement', 'atmos-us']
r['original']['quotes'] = [
    # The earlier Atmos quotes stay: a later revision carries every quote of the ones before it.
    *copy.deepcopy(r['original']['quotes']),
    quote('boa-atmos-summit-product', "redemption fees are waived when booking travel on Alaska Airlines' network of airline partners."),
    quote('alaska-atmos-summit-announcement', 'When using points to book with our partners, save up to $25 per person on every roundtrip flight.'),
    quote('alaska-atmos-summit-announcement', 'Partner-imposed surcharges and government taxes and fees apply.'),
]

# HK Pulse mainland China / Macau mobile payments
old = latest('rule.hsbc-hk-hk-pulse-dual-currency-diamond.mobile')
r = revise(old)
title = (r['content']['title'], 'Mainland / Macau mobile-payment rewards', '內地澳門流動支付獎賞')
set_text(r, title,
         ('2026年7月1日至12月31日：内地澳门二维码或流动支付签账获额外5倍奖赏钱（约2%），限首 HK$80,000 合资格签账，无需登记。页面所称最高4.4%另含须登记的自主奖赏。',
          'From 1 July to 31 December 2026, QR code or mobile payments in mainland China and Macau earn an extra 5 times RewardCash (about 2%) on the first HK$80,000 of eligible spending, with no registration. The advertised 4.4% also counts a choice-based reward that needs registration.',
          '2026年7月1日至12月31日：內地澳門二維碼或流動支付簽賬獲額外5倍獎賞錢（約2%），限首 HK$80,000 合資格簽賬，無需登記。頁面所稱最高4.4%另含須登記的自主獎賞。'),
         {'lang': 'en-HK', 'title': 'Mainland China and Macau mobile payment rewards (2026)',
          'summary': 'Extra 5 times RewardCash on QR code or mobile payments in mainland China and Macau until 31 December 2026, on the first HK$80,000 of eligible transactions.',
          'howToUse': ['Pay by QR code or mobile payment in Renminbi or Macau Pataca; some transaction types are excluded.'],
          'quotes': [quote('hsbc-pulse-srp-2026', 'The promotional period is from 1 July 2026 until 31 December 2026, both days inclusive.'),
                     quote('hsbc-pulse-srp-2026', 'you will be entitled to extra 5 times RewardCash for the Eligible Transactions (which are made through QR Code Payment and/or Mobile Payment in mainland China and Macau)'),
                     quote('hsbc-pulse-srp-2026', 'Your first HKD80,000 Eligible Transactions are entitled to receive the offer.')]})
r['original']['quotes'] = copy.deepcopy(old['original']['quotes']) + r['original']['quotes']
r['validity'].update(effectiveFrom='2026-07-01', effectiveThrough='2026-12-31')
r['terms'].update(period='promotion-period', requiresEnrollment=False)
r['conditions']['all'] = []
r['facets']['unlock'] = {'type': 'automatic'}
r['evidence'].update(sourceIds=['hsbc-pulse-srp-2026', 'hsbc-pulse'])

n = revise(r)
set_text(n, title,
         ('2027年：先在 Reward+ 登记，当月合资格签账累积满 RMB3,000 后，内地澳门二维码或流动支付签账获额外2.6%奖赏钱，每月上限 $100 奖赏钱。页面所称最高5%另含须登记的自主奖赏。',
          'In 2027, register in Reward+ first; after RMB3,000 of eligible transactions in a calendar month, QR code or mobile payments in mainland China and Macau earn an extra 2.6% RewardCash, capped at $100 RewardCash a month. The advertised 5% also counts a choice-based reward that needs registration.',
          '2027年：先在 Reward+ 登記，當月合資格簽賬累積滿 RMB3,000 後，內地澳門二維碼或流動支付簽賬獲額外2.6%獎賞錢，每月上限 $100 獎賞錢。頁面所稱最高5%另含須登記的自主獎賞。'),
         {'lang': 'en-HK', 'title': 'Mainland China and Macau mobile payment rewards (2027)',
          'summary': 'In 2027, an extra 2.6% RewardCash after RMB3,000 of eligible spending in a calendar month, capped at $100 RewardCash a month; register in Reward+ first.',
          'howToUse': ['Register in the Reward+ app before spending; earlier transactions do not count.'],
          'quotes': [quote('hsbc-pulse-srp-2027', 'The promotional period is from 1 January 2027 until 31 December 2027, both days inclusive.'),
                     quote('hsbc-pulse-srp-2027', 'you can earn extra RewardCash at 2.6% on Eligible Transactions made through QR Code Payment and/or Mobile Payment in mainland China and Macau after you have accumulated RMB3,000 in Eligible Transactions in a calendar month'),
                     quote('hsbc-pulse-srp-2027', 'The extra RewardCash earned is capped at $100 RewardCash per calendar month'),
                     quote('hsbc-pulse-srp-2027', 'successfully register via HSBC Reward+ App before making any Eligible Transactions')]})
n['original']['quotes'] = copy.deepcopy(r['original']['quotes']) + n['original']['quotes']
n['validity'].update(effectiveFrom='2027-01-01', effectiveThrough='2027-12-31')
n['terms']['requiresEnrollment'] = True
n['conditions']['all'] = copy.deepcopy(old['conditions']['all'])
n['facets']['unlock'] = {'type': 'enrollment'}
n['evidence']['sourceIds'] = ['hsbc-pulse-srp-2027', 'hsbc-pulse-srp-2026', 'hsbc-pulse']


for zh, (en, tw) in TEXT.items():
    i18n['en-US'].setdefault(zh, en)
    i18n['zh-TW'].setdefault(zh, tw)

write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(i18n_path, i18n)
