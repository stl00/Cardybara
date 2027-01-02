#!/usr/bin/env python3
"""Welcome-bonus eligibility rules for the US issuers (#1218, part of #1215), checked 2027-01-01.

Runs once and offline. Method: signed-out GET of public issuer product and terms pages only (no browser, no login,
no forms). Each quote is under 15 words and was found verbatim in the page text on the check day. Where a page text
could not be read (script-rendered footnotes) or gives no lookback, the rule says `unknown` with no invented number.

Two new rule kinds: `bonus-eligibility` (one card or a family: which date starts the clock, for how many months, and
the cross-card conditions) and `application-rule` (issuer-wide rules such as Chase 5/24 or an Amex card limit).
Clock values: lifetime | since-bonus | since-opened | since-closed | while-held | unknown.
"""
import json
from datetime import date, timedelta
from pathlib import Path

CHECKED = '2027-01-01'
REVIEW_AFTER = (date.fromisoformat(CHECKED) + timedelta(days=90)).isoformat()
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources, taxonomy = (load(base / n) for n in ('rules.json', 'sources.json', 'taxonomy.json'))
products = {p['id'] for p in load(root / 'src/data/card-products.json')['products']}
# Legacy catalogue products carry no rules by design (tests/card-product-match.test.mjs), so issuer-wide rules list only products that do.
with_rules = {pid for r in rules for pid in r['productIds']}

SRC = {  # id: (title, url)
    'chase-sapphire-preferred-page': ('Chase · Sapphire Preferred 产品页', 'https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred'),
    'chase-sapphire-upgrade': ('Chase · Preferred 升级 Reserve 说明', 'https://www.chase.com/personal/credit-cards/education/chase-cards/upgrading-to-sapphire-reserve-from-sapphire-preferred'),
    'chase-freedom-unlimited-page': ('Chase · Freedom Unlimited 产品页', 'https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited'),
    'citi-premier-info': ('Citi · Strata Premier 附加信息页', 'https://www.citi.com/credit-cards/citi-premier-credit-card/additional-information'),
    'citi-strata-elite-info': ('Citi · Strata Elite 附加信息页', 'https://www.citi.com/credit-cards/citi-strata-elite-credit-card/additional-information'),
    'citi-double-cash-page': ('Citi · Double Cash 产品页', 'https://www.citi.com/credit-cards/citi-double-cash-credit-card'),
    'wf-active-cash-page': ('Wells Fargo · Active Cash 产品页', 'https://creditcards.wellsfargo.com/active-cash-credit-card/'),
    'wf-autograph-page': ('Wells Fargo · Autograph 产品页', 'https://creditcards.wellsfargo.com/autograph-visa-credit-card/'),
    'usbank-altitude-connect-page': ('U.S. Bank · Altitude Connect 产品页', 'https://www.usbank.com/credit-cards/altitude-connect-visa-signature-credit-card.html'),
    'usbank-altitude-go-page': ('U.S. Bank · Altitude Go 产品页', 'https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html'),
    'amex-gold-page': ('Amex · 金卡产品页', 'https://www.americanexpress.com/us/credit-cards/card/gold-card/'),
    'capone-venture-x-page': ('Capital One · Venture X 产品页', 'https://www.capitalone.com/credit-cards/venture-x/'),
    'boa-premium-rewards-page': ('Bank of America · Premium Rewards 产品页', 'https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/'),
    'barclays-us-home': ('Barclays US · 官网首页', 'https://www.barclaycardus.com/'),
}
ids = {s['id'] for s in sources}
for sid, (title, url) in SRC.items():
    if sid not in ids:
        sources.append({'id': sid, 'title': title, 'url': url, 'checkedAt': CHECKED, 'authority': 'official'})

HOW_KNOWN = ['申请前对照你自己的开卡、拿过红利和销卡日期；发卡行在申请时才做最终判断。']
HOW_UNKNOWN = ['这家发卡行的公开页面没有写出可核对的期限；申请前以申请页当天显示的条款为准，不要按论坛说法推算。']
HOW_KNOWN_EN = ['Compare your own open, bonus and close dates with this rule; the issuer decides at application.']
HOW_UNKNOWN_EN = ['The issuer’s public page gives no checkable lookback; rely on the terms shown on the application page that day, not forum lore.']

CLOCK_ZH = {'lifetime': '终身一次', 'since-bonus': '自上次拿到红利起算', 'since-opened': '自开卡日起算', 'since-closed': '自销卡日起算', 'while-held': '持有期间不可再申请', 'unknown': '公开页面没有写明'}
NEW = []


def rule(rid, kind, issuer, product_ids, source_ids, title, summary, terms, quotes, title_en, summary_en, unparsed, known=True):
    assert all(p in products for p in product_ids), rid
    r = {
        'id': rid, 'revision': 1, 'revisionId': f'{rid}@{CHECKED}.1', 'supersedes': None, 'status': 'published', 'kind': kind,
        'productIds': product_ids, 'market': {'country': 'US', 'issuer': issuer}, 'category': 'eligibility',
        'scenarioIds': ['card-ownership'], 'programmeIds': [],
        'content': {'title': title, 'summary': summary, 'howToUse': HOW_KNOWN if known else HOW_UNKNOWN},
        'terms': terms,
        'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': unparsed},
        'evidence': {'sourceIds': source_ids, 'checkedAt': CHECKED, 'verification': 'official-summary', 'supports': ['content.summary', 'terms'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    }
    if quotes:
        r['original'] = {'lang': 'en-US', 'title': title_en, 'summary': summary_en, 'howToUse': HOW_KNOWN_EN if known else HOW_UNKNOWN_EN,
                         'quotes': [{'sourceId': s, 'text': t} for s, t in quotes]}
        r['content']['translatedFrom'] = 'en-US'
    else:  # no readable quote: English text goes in as a display translation, not as an "original"
        r['translations'] = {'en-US': {'title': title_en, 'summary': summary_en, 'howToUse': HOW_KNOWN_EN if known else HOW_UNKNOWN_EN}}
    NEW.append(r)


def eligibility(slug, issuer, product_ids, source_ids, name_zh, name_en, scope, clock, months, quotes, summary_zh, summary_en,
                cross=None, also_while_held=False, known=True):
    terms = {'scope': scope, 'clock': clock, 'months': months, 'crossCard': cross or [], 'alsoBlockedWhileHeld': also_while_held}
    rule(f'rule.us.{slug}.bonus-eligibility', 'bonus-eligibility', issuer, product_ids, source_ids,
         f'{name_zh}开卡红利资格', summary_zh, terms, quotes, f'{name_en} welcome bonus eligibility', summary_en,
         summary_zh, known)


def p(*names):
    return list(names)

# Chase -------------------------------------------------------------------------------------------------------
sapphire = ['chase-us-chase-sapphire-preferred-credit-card', 'chase-us-sapphire-reserve']
eligibility('chase-sapphire', 'Chase', sapphire, ['chase-sapphire-preferred-page', 'csr-product', 'chase-sapphire-upgrade'],
            'Chase Sapphire（Preferred、Reserve）', 'Chase Sapphire (Preferred, Reserve)', {'type': 'family', 'familyId': 'chase-sapphire'},
            'unknown', None,
            [('chase-sapphire-preferred-page', 'previously held this card or received a new cardmember bonus for this card'),
             ('chase-sapphire-preferred-page', 'This credit card is unavailable to you if you currently have this card open'),
             ('chase-sapphire-upgrade', 'Sapphire Preferred cardmembers upgrading their card are ineligible for the welcome bonus offer')],
            '产品页写：曾持有本卡或拿过本卡红利可能不能再拿，当前持有则不能申请；页面没有写明期限（月数）。Preferred 升级为 Reserve 不能拿 Reserve 红利。',
            'The page says a past holder or past bonus receiver may not get the bonus and an open card blocks a new one. It gives no number of months. Upgrading Preferred to Reserve earns no Reserve bonus.',
            cross=[{'heldAny': ['chase-us-chase-sapphire-preferred-credit-card'], 'effect': 'no-bonus-on-product-change-to', 'products': ['chase-us-sapphire-reserve']}],
            also_while_held=True)
eligibility('chase-freedom-unlimited', 'Chase', ['chase-us-freedom-unlimited'], ['chase-freedom-unlimited-page'],
            'Chase Freedom Unlimited', 'Chase Freedom Unlimited', {'type': 'card'}, 'since-bonus', 24,
            [('chase-freedom-unlimited-page', 'received a new cardmember bonus for this credit card within the last 24 months')],
            '当前持有本卡，或 24 个月内拿过本卡红利，都不能再拿；从上次拿到红利起算。',
            'Not available to current holders or to anyone who received this card’s bonus in the last 24 months.',
            also_while_held=True)

# Citi --------------------------------------------------------------------------------------------------------
eligibility('citi-strata-premier', 'Citi', ['citi-us-citi-strata-premier-card'], ['citi-premier-info'],
            'Citi Strata Premier 与 Citi Premier', 'Citi Strata Premier and Citi Premier', {'type': 'family', 'familyId': 'citi-premier'},
            'lifetime', None,
            [('citi-premier-info', 'currently have or previously had a Citi Strata Premier or a Citi Premier account')],
            '持有或曾持有 Strata Premier 或 Premier 任一张，就不能再拿新开户红利，没有月数限制；Citi 还可能按你开卡、销卡的历史另作判断。',
            'Holding or ever having held either Strata Premier or Premier rules out the bonus, with no month limit. Citi may also weigh your opening and closing history.',
            cross=[{'heldAny': ['citi-us-citi-strata-premier-card'], 'effect': 'no-bonus-on-either'}], also_while_held=True)
eligibility('citi-strata-elite', 'Citi', ['citi-us-citi-strata-elite-card'], ['citi-strata-elite-info'],
            'Citi Strata Elite', 'Citi Strata Elite', {'type': 'card'}, 'lifetime', None,
            [('citi-strata-elite-info', 'currently have or previously had a Citi Strata Elite account')],
            '持有或曾持有本卡，就不能再拿新开户红利，没有月数限制。',
            'Holding or ever having held this card rules out the new account bonus, with no month limit.', also_while_held=True)
eligibility('citi-double-cash', 'Citi', ['citi-us-citi-double-cash-card'], ['citi-double-cash-page'],
            'Citi Double Cash', 'Citi Double Cash', {'type': 'card'}, 'since-bonus', 48,
            [('citi-double-cash-page', 'received a new account bonus for a Citi Double Cash account'),
             ('citi-double-cash-page', 'in the past 48 months'),
             ('citi-double-cash-page', 'converted another Citi credit card account on which you earned a new account bonus')],
            '48 个月内拿过 Double Cash 红利不能再拿；把另一张 48 个月内拿过红利的 Citi 卡转成 Double Cash 也算。',
            'No bonus if you received one on Double Cash in the past 48 months, or converted another Citi card that earned a bonus in that window.',
            cross=[{'convertedFromBonusCardWithinMonths': 48, 'issuer': 'Citi'}])

# Wells Fargo -------------------------------------------------------------------------------------------------
for slug, pid, sid, zh, en in [('wells-fargo-active-cash', 'wells-fargo-us-active-cash-card', 'wf-active-cash-page', 'Wells Fargo Active Cash', 'Wells Fargo Active Cash'),
                               ('wells-fargo-autograph', 'wells-fargo-us-autograph-card', 'wf-autograph-page', 'Wells Fargo Autograph', 'Wells Fargo Autograph')]:
    eligibility(slug, 'Wells Fargo', [pid], [sid], zh, en, {'type': 'card'}, 'since-opened', 48,
                [(sid, 'opened one within the last 48 months from the date of the application')],
                '持有本卡，或 48 个月内开过本卡，不能再拿红利，即使已销卡且余额为零；从开卡日起算。',
                'You may not get the bonus if you hold the card or opened one in the last 48 months, even if closed with a zero balance.')

# U.S. Bank ---------------------------------------------------------------------------------------------------
eligibility('us-bank-altitude-connect', 'U.S. Bank', ['us-bank-us-altitude-connect-visa-signature-card'], ['usbank-altitude-connect-page'],
            'U.S. Bank Altitude Connect', 'U.S. Bank Altitude Connect', {'type': 'card'}, 'since-bonus', 60,
            [('usbank-altitude-connect-page', 'received a new account bonus for this product in the last five years')],
            '现有或以前的持卡人，最近五年内拿过本卡红利，就不能再拿；从上次拿到红利起算。',
            'Existing or previous holders who received this product’s bonus in the last five years are not eligible.')

# Explicit unknowns: the public page text does not state a lookback we could read ------------------------------
def unknown(slug, issuer, pids, sid, zh, en, why_zh, why_en):
    eligibility(slug, issuer, pids, [sid], zh, en, {'type': 'family', 'familyId': slug}, 'unknown', None, [],
                why_zh, why_en, known=False)

amex = [x for x in sorted(with_rules) if x.startswith('amex-us-') and 'corporate' not in x]
unknown('amex-us', 'Amex', amex, 'amex-gold-page', 'Amex 美国个人与商业卡', 'Amex US personal and business cards',
        '公开产品页没有读到迎新条款文字（页面过长，资格句未出现在可读部分）；不采用论坛说法，记为未知。',
        'The public product page text did not include the welcome-offer eligibility sentence we could read; no forum rule is used. Unknown.')
unknown('capital-one', 'Capital One', ['capital-one-us-venture-rewards-credit-card', 'capital-one-us-venture-x-rewards-credit-card', 'capital-one-us-savor-credit-card', 'capital-one-us-quicksilver-rewards-credit-card', 'capital-one-us-venture-x-business-card'],
        'capone-venture-x-page', 'Capital One 主力卡', 'Capital One main cards',
        '公开产品页的脚注由脚本加载，没有读到文字；不采用论坛说法，记为未知。',
        'The footnotes on the public product page load by script and could not be read; no forum rule is used. Unknown.')
unknown('bank-of-america', 'BOA', ['boa-us-bank-of-america-premium-rewards-credit-card', 'boa-us-bank-of-america-premium-rewards-elite-credit-card', 'boa-us-bank-of-america-travel-rewards-credit-card', 'boa-us-bank-of-america-unlimited-cash-rewards', 'boa-us-customized-cash-rewards-visa-signature'],
        'boa-premium-rewards-page', 'Bank of America 主力卡', 'Bank of America main cards',
        '公开产品页只写了消费门槛，没有写谁不能拿红利；条款在另一页，记为未知。',
        'The public product page states only the spending condition, not who is excluded; the terms sit on another page. Unknown.')
unknown('barclays', 'Barclays', ['barclays-us-jetblue-card', 'barclays-us-jetblue-plus-card', 'barclays-us-wyndham-rewards-earner-card', 'barclays-us-emirates-skywards-premium-world-elite-mastercard'],
        'barclays-us-home', 'Barclays 主力联名卡', 'Barclays main co-brand cards',
        '各卡产品页当天读不到文字（页面不可访问或由脚本加载）；不采用论坛说法，记为未知。',
        'The card product pages could not be read that day (not reachable or script-loaded); no forum rule is used. Unknown.')
unknown('us-bank-other', 'U.S. Bank', ['us-bank-us-altitude-go-visa-signature-card', 'us-bank-us-cash-plus-visa-signature-card', 'us-bank-us-smartly-visa-signature-card'],
        'usbank-altitude-go-page', 'U.S. Bank 其他个人卡', 'U.S. Bank other personal cards',
        'Altitude Go 产品页没有写出红利资格句；只有 Altitude Connect 读到了期限，其余记为未知。',
        'The Altitude Go page has no bonus eligibility sentence; only Altitude Connect gave a lookback. Unknown for the rest.')

# Application rules (issuer-wide) ------------------------------------------------------------------------------
chase_all = sorted(x for x in with_rules if x.startswith('chase-us-') and 'business' not in x)
rule('rule.us.chase.application-rule.cards-opened', 'application-rule', 'Chase', chase_all, ['chase-sapphire-preferred-page', 'csr-product'],
     'Chase 近期开卡数量（5/24）', 'Chase 页面只说会把你开过、销过的卡数量计入红利资格，没有写出 5 张、24 个月、是否限于 Chase 卡；这些数字不采用论坛说法，记为未知。',
     {'rule': 'cards-opened-in-window', 'maxCards': None, 'windowMonths': None, 'anyIssuer': None, 'includesClosed': None, 'scope': 'bonus-eligibility'},
     [('chase-sapphire-preferred-page', 'number of cards you have opened and closed in determining your bonus eligibility'),
      ('csr-product', 'number of cards you have opened and closed in determining your bonus eligibility')],
     'Chase recent card count (5/24)', 'The page says Chase may weigh how many cards you opened and closed when judging the bonus. It states no count, no window and no issuer scope, so those stay unknown; no forum rule is used.',
     'Chase 页面：可能考虑你开卡与销卡的数量；数量、月数、发卡行范围均未写明。')
rule('rule.us.amex.application-rule.card-limit', 'application-rule', 'Amex', amex, ['amex-gold-page'],
     'Amex 可同时持有的信用卡数量上限', '公开产品页文字里没有读到上限；不采用论坛说法，记为未知。',
     {'rule': 'credit-card-limit', 'maxCards': None, 'windowMonths': None, 'anyIssuer': False, 'includesClosed': None, 'scope': 'application'},
     [], 'Amex limit on credit cards held', 'The public product page text states no limit we could read; no forum rule is used. Unknown.',
     'Amex 公开页面没有写出持卡数量上限。', known=False)

# Write ---------------------------------------------------------------------------------------------------------
existing = {r['id'] for r in rules}
for r in NEW:
    assert r['id'] not in existing, r['id']
rules[-1:-1] = NEW  # keep the last record last: tests/bilt-housing-terms.test.mjs edits rules.at(-1)
for kind in ('bonus-eligibility', 'application-rule'):
    if kind not in taxonomy['ruleKinds']:
        taxonomy['ruleKinds'].append(kind)
if not any(c['id'] == 'eligibility' for c in taxonomy['categories']):
    taxonomy['categories'].append({'id': 'eligibility', 'label': '开卡资格'})
taxonomy['bonusClocks'] = ['lifetime', 'since-bonus', 'since-opened', 'since-closed', 'while-held', 'unknown']
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'taxonomy.json', taxonomy)
# The knowledge day moves with the newest check date, or the app would hide these rules (tests/knowledge-visible.test.mjs).
manifest_path = base / 'manifest.json'
manifest = load(manifest_path)
manifest['asOf'] = CHECKED
manifest['snapshotId'] = 'cardybara-public-knowledge-2027-01-01.bonus-eligibility'
write(manifest_path, manifest)
print(len(NEW), 'rules,', len(SRC), 'sources')
