#!/usr/bin/env python3
"""Where each Citi US product's own public citi.com page says existing cardholders manage the account (#918), 2026-12-06.

Read signed out with curl on CHECKED (no login, no browser, no retailer or citiretailservices pages followed).
Only a sign-on link or a sentence on the product's own page counts. A page that names no place stays without the field:
unknown stays unknown, nothing is inferred from another product. Not recorded, with the reason:
  - 21 products: the page only points to the Citi Mobile App / generic "manage your account" wording, names no host,
    or names a retailer account without a host (Macy's: "Macy's profile"; Best Buy: "My Best Buy account").
  - Goodyear: the page is a "Page Not Found" stub, so it is no product page.
  - Citi Rewards+, Premier, Prestige, ThankYou Preferred: their sourceUrl is not a citi.com product page.
Runs once and offline.
"""
import json
from pathlib import Path

CHECKED = '2026-12-06'
root = Path(__file__).resolve().parents[1]
P = 'https://www.citi.com/credit-cards/'
SITES = {
    'citi-us-the-home-depot-consumer-credit-card': ('citiretailservices.citibankonline.com', P + 'citi-home-depot-consumer-credit-card', 'Already have a card? Sign on to manage your account'),
    'citi-us-pro-xtra-credit-card': ('www.retailservicescommercial.citi.com', P + 'home-depot-pro-xtra-credit-card', 'Already have a card? Sign on to manage your account'),
    'citi-us-wayfair-credit-cards': ('www.wayfair.accountonline.com', P + 'wayfair-credit-cards', 'Manage Your Account Online at wayfair.accountonline.com'),
    'citi-us-dillards-credit-cards': ('dillards.accountonline.com', P + 'dillards-credit-cards', 'Manage Your Account Online at dillards.accountonline.com'),
}


def load(p):
    return json.loads(p.read_text())


def write(p, d):
    p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')


cat_path, ov_path = root / 'src/data/card-products.json', root / 'src/data/card-product-overrides.json'
cat, ov = load(cat_path), load(ov_path)
for pid, (host, url, quote) in SITES.items():
    site = {'host': host, 'sourceUrl': url, 'checkedAt': CHECKED, 'quote': quote}
    product = next(p for p in cat['products'] if p['id'] == pid)
    if 'accountSite' in product:
        raise SystemExit(f'already applied: {pid}')
    assert product['sourceUrl'] == url
    product['accountSite'] = site
    patch = next((o for o in ov if o['id'] == pid), None)
    if patch is None:
        patch = {'id': pid}
        ov.append(patch)
    patch['accountSite'] = site
write(cat_path, cat)
write(ov_path, ov)
