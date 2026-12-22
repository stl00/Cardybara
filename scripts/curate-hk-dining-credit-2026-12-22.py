#!/usr/bin/env python3
"""Amex HK Global Dining Credit per half-year, and a snapshot date the app can see (#1376).

Runs once and offline. Sources: the issuer's public Global Dining Credit page and its two terms PDFs (2025-2026 and
2027), read signed out on 2026-12-22. Quotes are one sentence each.

- The four dining credit rules become HK$500 per calendar half-year and end 2026-12-31; the 2027 terms, which need a new
  registration from 2027-01-04, are separate rules.
- Products with published benefit rules but no profile get one, otherwise the app shows none of their benefits.
- manifest.asOf moves to the day of this pass: revisions checked after it are ignored by the app.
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
if any(r['evidence']['checkedAt'] == CHECKED and '.dining-credit-' in r['id'] for r in rules):
    raise SystemExit('already applied')

PDF = 'https://www.americanexpress.com/content/dam/amex/hk/benefits/pdf/'
S_PAGE, S_2026, S_2027 = 'amex-hk-global-dining-credit', 'amex-hk-global-dining-credit-terms-2026', 'amex-hk-global-dining-credit-terms-2027'
for sid, url, title in [
    (S_PAGE, 'https://www.americanexpress.com/en-hk/benefits/offers/dining/global-dining-credit/index.html', 'Amex HK · Global Dining Credit'),
    (S_2026, PDF + 'GDC_TnC.pdf', 'Amex HK · Global Dining Credit 条款（至 2026-12-31）'),
    (S_2027, PDF + 'GDC_TnC_2027.pdf', 'Amex HK · Global Dining Credit 条款（2027）'),
]:
    sources.append({'id': sid, 'url': url, 'title': title, 'checkedAt': CHECKED, 'authority': 'official'})

PRODUCTS = ['amex-hk-hk-the-platinum-card', 'amex-hk-hk-american-express-peninsula-platinum-card']
FORFEIT = 'Unused credit will be forfeited after each redemption period.'
QUOTES = {
    2026: [(S_PAGE, 'The fourth redemption period runs from July 1 to December 31, 2026.'), (S_2026, FORFEIT)],
    2027: [(S_2027, 'The second redemption period runs from July 1 to December 31, 2027.'), (S_2027, FORFEIT)],
}


def fill(r, year, local):
    # A new revision keeps every quote it supersedes; the 2027 rule is a new rule and quotes only its own terms.
    quotes = (r['original']['quotes'] if year == 2026 else []) + [{'sourceId': s, 'text': t} for s, t in QUOTES[year]]
    zh_where, en_where = ('本地', 'local') if local else ('海外', 'abroad')
    place = '在香港的参与餐厅' if local else '在香港以外的参与餐厅'
    window = '2026 年下半年一期到 12-31 为止' if year == 2026 else '礼遇期为 2027-01-04 至 2027-12-31，须在此期间重新登记'
    zh = (f'每半年（1–6 月、7–12 月）{zh_where}餐饮最高 500 港币账单抵扣，全年合计 1000 港币；没用完的额度每期结束作废。'
          f'{window}。须先在 Amex HK App 登记，再用主卡{place}亲身堂食付款；附属卡、外卖、网上付款、礼券和订金不算。')
    en_window = 'The current period ends 31 December 2026.' if year == 2026 else 'Valid 4 January to 31 December 2027, with a new registration in that window.'
    en = (f'Up to HK$500 statement credit for {en_where} dining in each half-year (January-June, July-December), HK$1,000 a year in total; '
          f'unused credit is forfeited each period. {en_window} Register in the Amex HK App first, then pay in person with the Basic Card at a '
          'participating restaurant; supplementary cards, takeaway, online payment, vouchers and deposits do not count.')
    r['content'].update(title=f'环球餐饮抵扣：{zh_where}', summary=zh, howToUse=[
        '先核对卡种、地区及当前官方条款。', f'先登记，再用主卡{place}堂食付款；用餐前核对参与餐厅名单。',
        '再核对个人资格、登记和剩余额度；知识库不代办操作。'])
    r['original'].update(title=f'Global Dining Credit: {en_where}', summary=en,
                         howToUse=[f'Register first, then pay in person with the Basic Card at a participating {en_where} restaurant; check the list before dining.'],
                         quotes=quotes)
    r['terms'] = {'category': 'credit', 'period': 'calendar-half-year', 'amount': 500, 'currency': 'HKD'}
    r['validity'] = {'effectiveFrom': None if year == 2026 else '2027-01-04', 'effectiveThrough': f'{year}-12-31', 'enrollBy': None}
    r['conditions']['unparsedText'] = zh
    r['evidence'].update(sourceIds=list(dict.fromkeys(q['sourceId'] for q in quotes)), checkedAt=CHECKED)
    r['review'] = {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'}
    r['facets'] = {'form': 'statement-credit', 'unlock': {'type': 'enrollment'}}
    return r


for pid in PRODUCTS:
    for old in [r for r in rules if r['productIds'] == [pid] and '.dining-credit-' in r['id']]:
        if any(x['supersedes'] == old['revisionId'] for x in rules):
            continue
        local, n = old['id'].endswith('-local'), old['revision'] + 1
        cur = fill(copy.deepcopy(old), 2026, local)
        cur.update(revision=n, revisionId=f'{old["id"]}@{CHECKED}.{n}', supersedes=old['revisionId'])
        nxt = fill(copy.deepcopy(old), 2027, local)
        nid = old['id'] + '-2027'
        nxt.update(id=nid, revision=1, revisionId=f'{nid}@{CHECKED}.1', supersedes=None)
        rules += [cur, nxt]

for r in rules:
    if r['status'] != 'published' or r['kind'] != 'benefit':
        continue
    for pid in r['productIds']:
        if pid in manifest['profileMetadata']:
            continue
        manifest['profileProductIds'].append(pid)
        manifest['profileMetadata'][pid] = {
            'checkedAt': CHECKED, 'coverage': 'issuer-page-summary', 'market': dict(r['market']), 'communitySourceIds': [], 'changeNotes': [],
            'knowledgeGaps': ['只收录了部分福利；未列出的福利不代表没有。', '个人登记、使用进度及完整保障细则尚未核实。'], 'feeNotes': None}
        print('profile', pid)

manifest['asOf'] = CHECKED
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.hk-dining-credit'
write('rules.json', rules)
write('sources.json', sources)
write('manifest.json', manifest)
