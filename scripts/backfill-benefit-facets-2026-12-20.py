#!/usr/bin/env python3
"""Backfill benefit facets on every current benefit rule and re-derive category (#1245, epic #1242).

Mechanical first pass over the rule's own data: `terms`, `terms.coupon`, `original.quotes`, the
original title and the rule id suffix. Nothing is read from outside the repository and no quote,
amount, date or source changes. Every current published benefit rule gets one new revision
(`supersedes` points at the previous revision) whose only differences are `facets`, and
`category` / `terms.category` when the derivation table (`taxonomy.formToCategory`) says so.
`original` and every quote are carried over verbatim.

Facets the text does not state stay `unknown` (form, unlock) or absent (scope, quota, stacking,
requiresChoice). Rules that fell back to a default form are listed in the review output, never silently
accepted. Idempotent: a rule whose latest revision already carries facets is skipped.

Usage: backfill-benefit-facets-2026-12-20.py [--report review.json]
"""
import copy
import json
import re
import sys
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1]
path = root / 'src/data/knowledge/rules.json'
taxonomy = json.loads((root / 'src/data/knowledge/taxonomy.json').read_text(encoding='utf-8'))
FORM_TO_CATEGORY = taxonomy['formToCategory']
PERIODS = set(taxonomy['facets']['quotaPeriods'])
REVISION_DATE = '2026-12-20'

rules = json.loads(path.read_text(encoding='utf-8'))
latest = {}
for r in rules:
    if r['id'] not in latest or r['revision'] > latest[r['id']]['revision']:
        latest[r['id']] = r


def text_of(r):
    return ' '.join(q['text'] for q in (r.get('original') or {}).get('quotes', []))


def title_of(r):
    return ((r.get('original') or {}).get('title') or r['content']['title']).lower()


WALLET = re.compile(r'uber cash|travelbank|bilt cash|rewards dollars|disney rewards', re.I)
# Coverage types the validator can express; anything else is not moved into `protection`.
COVERAGE = [
    (re.compile(r'rental|car rental', re.I), 'rental-car'),
    (re.compile(r'purchase protection|purchase assurance', re.I), 'purchase-protection'),
    (re.compile(r'extended warranty', re.I), 'extended-warranty'),
    (re.compile(r'return protection', re.I), 'return-protection'),
    (re.compile(r'trip (cancellation|delay|interruption)|travel (and shopping )?protections|travel insurance|travel and shopping', re.I), 'travel-insurance'),
    (re.compile(r'baggage|lost luggage', re.I), 'lost-luggage'),
    (re.compile(r'roadside', re.I), 'roadside'),
]


def classify(r):
    """Return (form, reason). reason is 'rule' when a pattern decided, else the fallback used."""
    cat, s, t, q = r['category'], r['id'].split('.')[-1], title_of(r), text_of(r)
    zh = r['content']['title']
    co = r['terms'].get('coupon')
    amount = r['terms'].get('amount')
    if cat == 'protection':
        return 'protection', 'rule'
    if co and co.get('delivery'):
        return co['delivery'], 'rule'
    if re.search(r'fee waiver|annual fee|waived partner|foreign currency transaction fee|foreign transaction', t) or '年费豁免' in zh or s in ('waiver', 'fee-waiver', 'fx'):
        return ('fee-refund' if re.search(r'refund', t) else 'fee-waiver'), 'rule'
    if s == 'fee-refund':
        return 'fee-refund', 'rule'
    if cat == 'lounge':
        return 'access', 'rule'
    if re.search(r'appreciation bonus|engagement bonus', t) or s == 'cashplus':
        # A bonus the quotes say is paid as a card statement credit is a statement credit; one paid elsewhere
        # (e.g. into a linked cash account) is a cash bonus, which does not derive `credit`.
        return ('statement-credit' if re.search(r'statement credit', q, re.I) else 'cash-bonus'), 'rule'
    if re.search(r'^complimentary (dashpass|apple)|soho friends', t):
        return 'subscription', 'rule'
    if re.search(r'priority pass|admirals club membership|united club membership|sky club|lounge', t) and not re.search(r'\$\d+ off', t):
        return 'access', 'rule'
    if re.search(r'two-for-one|buy-1-get-1|buy one', t):
        return 'bogo', 'rule'
    if re.search(r'fewer points|award flight discount|off award|airfare paid with points|buying or gifting miles|points back on award|back on redemption|pay with rc', t) or s in ('award-discount', 'redemption-discount', 'redemption-rebate', 'miles-discount', 'award-rebate', 'airfare-savings', 'pay-with-rc'):
        return 'redemption-discount', 'rule'
    if re.search(r'elite night|\bstatus\b|medallion|\bmqd\b|premier qualifying|\bpqp\b|tier qualifying|\bxp\b|loyalty points|flight streak|a-list|diamond upgrade|status upgrade', t) or s in ('a-list-tqp', 'status-points', 'mqd-boost', 'mqd-headstart', 'diamond-upgrade', 'gold-upgrade', 'hyatt-explorist', 'ihg-diamond', 'southwest-alist'):
        return 'elite-status', 'rule'
    if re.search(r'companion|free night|reward night|travel together|voucher|economy plus|seat upgrades|anniversary free|fourth', t) or s in ('fourth-night', 'free-night', 'companion', 'companion-fare'):
        return 'certificate', 'rule'
    if re.search(r'bonus points|bonus miles|anniversary (bonus |miles|points|avios)|points on |accelerator|local spending|rewards bonus|earning bonus|preferred rewards|rewardcash|bonus per|better-together|prime card bonus|choice category boost|\d+x |mobile payment rewards|relationship|housing', t) or s in ('first-year', 'housing-points', 'balance-bonus', 'extra-rc', 'local-bonus', 'accelerator', 'mobile', 'smartly-earning-bonus', 'relationship-bonus', 'bonus-per-stay', 'stay-bonus'):
        return 'earning-boost', 'rule'
    if s == 'gift-card':
        return 'certificate', 'rule'
    if WALLET.search(t) or WALLET.search(q):
        return 'wallet-credit', 'rule'
    if re.search(r'checked bag|boarding|concierge|premier access|lifestyle collection|premier collection|the edit|fine hotels|hotel collection|room rate|property credit|bag', t) and not re.search(r'credit', t):
        return 'service', 'rule'
    if cat == 'promo':
        if re.search(r'\d+% (off|back)|savings|discount|member day|movie|inflight', t):
            return 'percent-discount', 'rule'
        if re.search(r'doordash|instacart|\$\d+ off|promotion', t + ' ' + q.lower()):
            return 'checkout-discount', 'rule'
        if re.search(r'credit', t):
            return 'statement-credit', 'rule'
        return 'unknown', 'unclassified'
    if re.search(r'\d+% (off|back|savings)|inflight savings|10% savings|% savings', t):
        return 'percent-discount', 'rule'
    if cat == 'hotel-service':
        if amount and re.search(r'credit|food', t):
            return 'statement-credit', 'rule'
        return 'service', 'fallback: hotel-service category'
    if cat in ('credit', 'spend-unlock') and amount:
        return 'statement-credit', ('rule' if cat == 'credit' or re.search(r'credit', t) else 'fallback: amount-bearing credit')
    if cat == 'credit':
        return 'statement-credit', 'fallback: credit category without amount'
    if cat == 'membership':
        # Protection-looking membership rules do not move into `protection`: the Costco Citi ones duplicate the
        # existing protection-* rules and the rest have no expressible coverage type. They are review items.
        return 'account-feature', 'fallback: membership account mechanics'
    return 'unknown', 'unclassified'


def coverage_for(r):
    t = title_of(r)
    for rx, kind in COVERAGE:
        if rx.search(t):
            return kind
    return None


def unlock_for(r):
    t = r['terms']
    q = text_of(r)
    co = t.get('coupon')
    if r['category'] == 'spend-unlock' or 'spendThreshold' in t:
        u = {'type': 'spend-threshold'}
        if isinstance(t.get('spendThreshold'), (int, float)) and t['spendThreshold'] > 0:
            u['amount'] = t['spendThreshold']
            if t.get('currency'):
                u['currency'] = t['currency']
        return u
    if co:
        e = co.get('enrollment')
        if e == 'required':
            return {'type': 'enrollment'}
        if e == 'link-card':
            return {'type': 'link-card'}
        if e == 'not-required':
            return {'type': 'automatic'}
    if re.search(r'\bCashPlus account\b', q):
        return {'type': 'relationship'}
    if t.get('requiresEnrollment') is True:
        return {'type': 'enrollment'}
    if re.search(r'\benroll|\bregister|\bsign up for|\bactivate\b', q, re.I):
        return {'type': 'enrollment'}
    if re.search(r'\blink(ed)? (your|the|a) ', q, re.I):
        return {'type': 'link-card'}
    if re.search(r'\bautomatic(ally)?\b|no enrollment', q, re.I):
        return {'type': 'automatic'}
    return {'type': 'unknown'}


CHANNELS = [
    (re.compile(r'fine hotels|\bFHR\b', re.I), 'amex-fhr'),
    (re.compile(r'hotel collection|\bTHC\b', re.I), 'amex-thc'),
    (re.compile(r'american express travel|amex travel', re.I), 'amex-travel'),
    (re.compile(r'the edit', re.I), 'chase-the-edit'),
    (re.compile(r'chase travel', re.I), 'chase-travel'),
    (re.compile(r'front desk', re.I), 'front-desk'),
]


def scope_for(r):
    q = text_of(r)
    co = r['terms'].get('coupon') or {}
    scope = {}
    ch = [cid for rx, cid in CHANNELS if rx.search(q + ' ' + ' '.join(co.get('eligibleChannels', [])))]
    if ch:
        scope['channels'] = ch
    ac = co.get('additionalCards') or {}
    if ac.get('sharesCap') is True:
        scope['cardholders'] = 'all-cards-share-cap'
    elif ac.get('eligible') is False:
        scope['cardholders'] = 'basic-only'
    if co.get('eligibleCountries'):
        scope['geography'] = {'kind': 'countries', 'countries': sorted(co['eligibleCountries'])}
    if r['id'].endswith('.fx'):
        scope['basis'] = 'currency'
    return scope


def choice_for(r):
    q = text_of(r)
    if re.search(r'\bselect(ed)?\b[^.]{0,40}\bairline|\bone (qualifying )?airline', q, re.I):
        return {'what': 'airline', 'frequency': 'unknown'}
    if r['id'].endswith('.choice-category'):
        return {'what': 'category', 'frequency': 'each-period'}
    return None


def facets_for(r):
    form, reason = classify(r)
    category = FORM_TO_CATEGORY.get(form, r['category'])
    terms = r['terms']
    cov = None
    if category == 'protection' and r['category'] != 'protection':
        cov = coverage_for(r)
        if cov is None:
            form, category, reason = 'account-feature', 'channel', 'fallback: protection without a coverage type'
    f = {'form': form, 'unlock': unlock_for(r)}
    sc = scope_for(r)
    if sc:
        f['scope'] = sc
    qty = terms.get('quantity')
    if isinstance(qty, int) and qty >= 1 and terms.get('period') in PERIODS and form in ('certificate', 'bogo', 'access', 'service'):
        f['quota'] = {'uses': qty, 'period': terms['period']}
    ch = choice_for(r)
    if ch:
        f['requiresChoice'] = ch
    return f, category, cov, reason


# Golden-row fixes (epic #1242 table) that the facet pass alone does not make. Each is its own revision after the
# facet revision and is backed by a quote the rule already carries; nothing is read from outside the repository.
UBER_CASH = 'rule.amex-us-us-the-platinum-card.uber-cash'
COSTCO = 'citi-us-costco-anywhere-visa-business-card-by-citi'
DUPLICATE = f'rule.{COSTCO}.purchase-protection'
PROTECTION = f'rule.{COSTCO}.protection-purchase-protection'


def next_revision(prev):
    new = copy.deepcopy(prev)
    new['revision'] = prev['revision'] + 1
    new['revisionId'] = f"{prev['id']}@{REVISION_DATE}.{new['revision']}"
    new['supersedes'] = prev['revisionId']
    return new


def golden_fixes(out):
    """Row 11: Platinum Uber Cash December bonus as a month schedule (its quote: $15 each month plus a bonus $20 in
    December). Row 17: the Costco membership purchase-protection rule duplicates the protection rule; it is withdrawn
    in favour of that rule, which first takes over the duplicate's longer quote so no issuer wording leaves the
    current knowledge."""
    ids = {r['revisionId'] for r in out}
    head = {}
    for r in out:
        if r['id'] not in head or head[r['id']]['revision'] < r['revision']:
            head[r['id']] = r
    added = []
    u = head[UBER_CASH]
    if 'monthlyAmounts' not in u['terms']:
        assert any('plus a bonus $20 in December' in q['text'] for q in u['original']['quotes'])
        assert u['terms']['amount'] == 15 and u['terms']['period'] == 'calendar-month'
        new = next_revision(u)
        new['terms']['monthlyAmounts'] = [15] * 11 + [35]
        added.append(new)
    d, p = head[DUPLICATE], head[PROTECTION]
    if d['status'] != 'withdrawn':
        quotes = p['original']['quotes']
        missing = [q for q in d['original']['quotes'] if q not in quotes]
        if missing:
            new = next_revision(p)
            new['original']['quotes'] = quotes + copy.deepcopy(missing)
            added.append(new)
        new = next_revision(d)
        new['status'] = 'withdrawn'
        new['terms']['replacedByRuleId'] = PROTECTION
        added.append(new)
    assert not ids & {r['revisionId'] for r in added}
    out.extend(added)
    return len(added)


def main():
    report = {'fallback': [], 'unknownForm': [], 'categoryMoves': {}}
    moves = Counter()
    out = list(rules)
    n = 0
    for r in latest.values():
        if r['status'] != 'published' or r['kind'] != 'benefit' or 'facets' in r:
            continue
        f, category, cov, reason = facets_for(r)
        new = copy.deepcopy(r)
        new['revision'] = r['revision'] + 1
        new['revisionId'] = f"{r['id']}@{REVISION_DATE}.{new['revision']}"
        new['supersedes'] = r['revisionId']
        if category != r['category']:
            new['category'] = category
            new['terms']['category'] = category
            moves[f"{r['category']} -> {category}"] += 1
        if cov and 'coverage' not in new['terms']:
            new['terms']['coverage'] = {'type': cov, 'basis': None, 'requiresCardPayment': None, 'exclusions': []}
        new['facets'] = f
        out.append(new)
        n += 1
        if f['form'] == 'unknown':
            report['unknownForm'].append(r['id'])
        if reason != 'rule':
            report['fallback'].append({'id': r['id'], 'form': f['form'], 'reason': reason})
    fixes = golden_fixes(out)
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    report['categoryMoves'] = dict(moves)
    print(f'new revisions: {n} facet, {fixes} golden-row fixes')
    for k, v in sorted(moves.items()):
        print(' ', k, v)
    print('unknown form:', len(report['unknownForm']), 'fallback:', len(report['fallback']))
    if '--report' in sys.argv:
        Path(sys.argv[sys.argv.index('--report') + 1]).write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding='utf-8')


main()
