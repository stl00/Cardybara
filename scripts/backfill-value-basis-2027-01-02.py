#!/usr/bin/env python3
"""Add facets.valueBasis to every current credit rule and every current promo certificate, BOGO, checkout discount
and cash bonus (#1248, epic #1242).

valueBasis describes how restricted the value is (cash-like, broad-category, single-merchant, portal-priced,
variable). It is not a dollar valuation. The class is decided from the rule's own facets, partner, scope channels,
original title and id; nothing is read from outside the repository and no quote, amount or date changes. Each
affected rule gets one new revision whose only difference is `facets.valueBasis`. A rule no pattern decides stops
the run and is listed, so nothing is classified by default. Idempotent.

Usage: backfill-value-basis-2027-01-02.py
"""
import copy
import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
path = root / 'src/data/knowledge/rules.json'
DATE = '2027-01-02'
rules = json.loads(path.read_text(encoding='utf-8'))
latest = {}
for r in rules:
    if r['id'] not in latest or r['revision'] > latest[r['id']]['revision']:
        latest[r['id']] = r

# Exact decisions that a pattern would get wrong. Reasons from the rule's own quotes.
OVERRIDE = {
    'us-bank-us-shield-visa-card.annual-credit': 'cash-like',  # any purchases for 11 months
    'us-bank-us-business-shield-visa-card.annual-credit': 'portal-priced',  # Travel Center spend
    'amex-ca-ca-american-express-gold-rewards-card.100-annual-travel-credit': 'portal-priced',  # booked through Amex Travel
    'amex-hk-hk-american-express-peninsula-platinum-card.vacation-credit': 'single-merchant',  # three hotel groups
    'amex-us-us-schwab-platinum-card.appreciation-bonus': 'cash-like',  # statement credit on any spend
    'amex-us-us-morgan-stanley-platinum-card.cashplus': 'cash-like',  # cash deposit
    'citi-us-citi-strata-elite-card.splurge': 'single-merchant',  # choice of up to 2 listed brands
    'chase-us-ihg-premier.anniversary-new': 'variable',
    'chase-us-ihg-premier.food-new': 'single-merchant',  # IHG hotels
    'chase-us-ihg-one-rewards-business-credit-card.food-beverage': 'single-merchant',
    'chase-us-ihg-one-rewards-premier-select-credit-card.food-beverage': 'single-merchant',
    'bilt-us-bilt-obsidian-card.bilt-cash-2027': 'portal-priced',  # Bilt's own programme currency
    'bilt-us-bilt-palladium-card.bilt-cash': 'portal-priced',
    'bilt-us-bilt-palladium-card.bilt-cash-2027': 'portal-priced',
}
# First match wins. Tested against "<rule id suffix after the product> | <original title>".
TABLE = [
    # Issuer portal or issuer programme only.
    ('portal-priced', r'hotel-credit.*\b(amex-fhr|THC)\b|lodging|\.edit\b|select-hotels|chase-travel|^capital-one.*\.(travel|lifestyle-collection|premier-collection)\b|bilt-travel-hotel|bilt.*\.hotel-credit|hsbc-us-elite.*travel-credit|priceline.*cruise|hilton-honors-aspire-card\.flight|amex-ca.*\.travel\b|amex-us-us-business-platinum-card\.hotel-credit|amex-us-us-the-platinum-card\.hotel-credit|citi-us-citi-strata-.*hotel-benefit|chase-us-chase-sapphire-preferred-credit-card\.hotel-credit'),
    # Awards, certificates, BOGO, free nights and anything worth what the user redeems.
    ('variable', r'companion|free-night|extra-night|fourth-night|anniversary-free|spend-free-night|economy-plus|flight-voucher|gift-card|travel-together|\.dining \| "Two-For-One|hsbc-hk.*dining|reward-flight-credit|extra-night-30k|appreciation-bonus|cashplus'),
    # One merchant, brand group or single-purpose fee.
    ('single-merchant', r'uber|walmart|lululemon|oura|resy|dunkin|clear|disney|home-chef|adobe|dell|indeed|chatgpt|squarespace|peloton|lyft|stubhub|doordash|instacart|hilton|delta-(flight|stays)|turo|peacock|soho|blacklane|jsx|farelock|ziprecruiter|google-workspace|southwest|aa-vacations|jetblue|shops-credit|air-canada|inkind|avis|renowned|wyndham-rewards-earner-premier-card\.hotel-credit|rci|wholesale-club|lounge-discount|travelbank|united-hotels|united-business-card\.travel-credit|united-explorer-card\.travel-credit|quest\.travelbank|club-med|mandarin|peninsula-hotels|vacation-mandarin|vacation-peninsula|global-entry|nexus|trusted-traveler|inflight|aa-inflight|brand-credit'),
    # A whole category (travel, dining, rideshare, streaming, lifestyle, business spend).
    ('broad-category', r'dining|\.travel\b|travel-credit|airline|rideshare|streaming|tv-streaming|lifestyle|meal-delivery|digital|wireless|software|flexible-business|ad-software|hotel-benefit|hotel-credit|bilt-cash|vacation|splurge|food-beverage|soho|annual-credit|ink|taxi'),
    # Pays against any eligible spend.
    ('cash-like', r'one-ap'),
]


def key(r):
    title = (r.get('original') or {}).get('title', '')
    return f"{r['id'][5:]} | {title}"


def classify(r):
    if r['id'][5:] in OVERRIDE:
        return OVERRIDE[r['id'][5:]]
    k = key(r)
    for basis, pat in TABLE:
        if re.search(pat, k, re.I):
            return basis
    return None


def wanted(r):
    f = r.get('facets') or {}
    if r['status'] != 'published' or 'valueBasis' in f:
        return False
    return r['category'] == 'credit' or (r['category'] == 'promo' and f.get('form') in ('bogo', 'certificate', 'checkout-discount', 'cash-bonus'))


def main():
    out = list(rules)
    todo = [r for r in latest.values() if wanted(r)]
    unmatched = [r['id'] for r in todo if classify(r) is None]
    if unmatched:
        print('unclassified:', *unmatched, sep='\n  ')
        sys.exit(1)
    counts = {}
    added = []
    for r in sorted(todo, key=lambda r: r['id']):
        new = copy.deepcopy(r)
        new['revision'] = r['revision'] + 1
        new['revisionId'] = f"{r['id']}@{DATE}.{new['revision']}"
        new['supersedes'] = r['revisionId']
        new['facets']['valueBasis'] = classify(r)
        counts[new['facets']['valueBasis']] = counts.get(new['facets']['valueBasis'], 0) + 1
        added.append(new)
    # Keep the trailing Bilt housing records last: tests/bilt-housing-terms.test.mjs reads rules.json .at(-1).
    tail = 0
    while out[len(out) - 1 - tail]['id'].endswith('.housing-points'):
        tail += 1
    out[len(out) - tail:len(out) - tail] = added
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(len(todo), 'new revisions', counts)
    if '--listing' in sys.argv:
        for r in sorted(todo, key=lambda r: r['id']):
            print(classify(r), key(r))


main() if '--dry' not in sys.argv else print('\n'.join(f'{classify(r)} | {key(r)}' for r in sorted((r for r in latest.values() if wanted(r)), key=lambda r: r['id'])))
