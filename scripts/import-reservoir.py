#!/usr/bin/env python3
"""Weekly import of card reservoir records into a card batch (#1241, part of #1239).

The reservoir (~/.cardybara/reservoir, outside Git, see its SPEC.md) keeps whole issuer pages. This
repo is public, so a batch item carries one short quote (at most 22 words and 300 characters) and a
`rawRef` that points at the local snapshot:

  "rawRef": {"url": "...", "fetchedAt": "...", "sha256": "<of the saved page bytes>", "file": "raw/<id>/<date>/<text file>"}

Run once a week:

  python3 scripts/reservoir_art.py                                      # listing and card art of discovered cards
  python3 scripts/import-reservoir.py --stage-pages /tmp/pages          # writes the next batch-NN.json
  python3 scripts/curate-card-batch.py docs/knowledge/card-batches/batch-NN.json --pages /tmp/pages

The importer lists what it skipped and why. `--dry-run` writes nothing (no batch, no state).
Records are picked when their `extractedAt` differs from the one recorded in <reservoir>/import-state.json
(or is newer than `--since`).

What is imported: the primary and additional annual fee, earning rates in a known unit, and credits with
an amount and a stated period. Everything else stays in the reservoir. Wording that has no Chinese
translation yet is copied into the zh field as English; the coverage test and the app show it as is until a
translation pass replaces it. Facets (#1242) are left out, so they stay unknown.

A card that is not in card-products.json (`origin: discovered`) is added to the catalogue (card-products.json and
card-product-overrides.json, `verification: issuer-listed`) only when the record shows the issuer's own page lists it and
carries issuer card art (owner rule 2026-12-22, #1355):

  "listing": {"source": <index into sources>, "quote": "<short text copied from that saved page that names the card>"}
  "art": {"file": "catalog-<16 hex of sha256(sourceUrl)>.png|jpg", "sourceUrl": "...", "pageUrl": "...", "foundIn": "...", "terms": "unverified|requires-permission", "checkedAt": "YYYY-MM-DD", "sha256": "<of the image, when it waits in <reservoir>/art>"}

`listing.quote` must be found on the saved page text of that source, which must be `ok`. scripts/reservoir_art.py writes both.
The page and the image must be on that issuer's hosts in src/data/card-art-hosts.json. The image is in public/assets already or
waits in <reservoir>/art; a waiting one is copied there, with its rows in public/ASSET-SOURCES.md and public/card-art-sources.json.
A discovered card missing either is skipped and reported; nothing is guessed.

A card is skipped when: it already has rules (a changed page needs a new revision, not a new batch card);
it is not in card-products.json and fails the check above, or has no issuer card art;
it has no readable source page; or it has no fee, earning rate or credit that quotes cleanly.
"""
import argparse
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

from reservoir_art import allowed, art_name, hosts_for, image_kind

root = Path(__file__).resolve().parents[1]
QUOTE_WORDS, QUOTE_CHARS = 22, 300
UNITS = {'points-per-USD', 'points-per-HKD', 'points-per-CAD', 'miles-per-USD', 'miles-per-HKD', 'percent-cash-back'}
PERIODS = {'card-year': 'account-anniversary', 'calendar-year': 'calendar-year', 'monthly': 'calendar-month', 'quarterly': 'calendar-quarter', 'semi-annual': 'calendar-half-year', 'one-time': 'event-based', 'ongoing': 'ongoing'}
PERIOD_ZH = {'account-anniversary': '每个持卡年度', 'calendar-year': '每个自然年', 'calendar-month': '每月', 'calendar-quarter': '每季度', 'calendar-half-year': '每半年', 'event-based': '一次性', 'ongoing': '持续'}
SCENARIOS = (('dining', 'dining'), ('hotel', 'hotel-stay'), ('airline', 'airport'), ('lounge', 'airport'), ('travel', 'travel'), ('entertainment', 'entertainment'), ('shopping', 'shopping'), ('transport', 'ground-transport'))
EARNING_CATEGORIES = (('dining', 'dining'), ('restaurant', 'dining'), ('travel', 'travel'), ('airline', 'airline'), ('hotel', 'hotel'), ('shopping', 'shopping'), ('entertainment', 'entertainment'))
LANG = {'US': 'en-US', 'HK': 'en-HK', 'CA': 'en-CA'}
ART_HEADING = '## Issuer card art, added by the reservoir import (#1427)'
ADDITIONAL = re.compile(r'additional|supplementary|supp\b|extra card', re.I)


def clean(text):
    # The same normalisation curate-card-batch.py applies before it looks for a quote on the page.
    return re.sub(r'\s+', ' ', re.sub(r'[®™℠†‡*¤♦︎‌]', '', text)).strip()


def forms(amount):
    out = {f'{amount:,}', str(amount)}
    if isinstance(amount, float) and amount == int(amount):
        out |= {f'{int(amount):,}', str(int(amount))}
    return out


def quote_for(verbatim, number, page_text):
    """One short quote that contains `number` and is found on the page, or None."""
    text = clean(verbatim)
    pattern = re.compile(r'(?<![\d,.])(' + '|'.join(re.escape(f) for f in forms(number)) + r')(?![\d,]|\.\d)')
    for sentence in re.split(r'(?<=[.!?])\s+', text):
        if pattern.search(sentence):
            words = sentence.split()
            if len(words) > QUOTE_WORDS:
                at = next(i for i, w in enumerate(words) if pattern.search(w))
                start = max(0, min(at - 8, len(words) - QUOTE_WORDS))
                words = words[start:start + QUOTE_WORDS]
            quote = ' '.join(words)
            if len(quote) <= QUOTE_CHARS and quote in clean(page_text):
                return quote
    return None


def slug(text):
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')[:40] or 'item'


def art_bytes(art, res, root):
    """The image, from public/assets or else waiting in the reservoir with the hash recorded at download; None when unusable."""
    if not re.fullmatch(r'catalog-[0-9a-f]{16}\.(png|jpg)', art['file']):
        return None
    shipped, waiting = root / 'public/assets' / art['file'], res / 'art' / art['file']
    data = shipped.read_bytes() if shipped.exists() else waiting.read_bytes() if waiting.exists() else b''
    if not shipped.exists() and hashlib.sha256(data).hexdigest() != art.get('sha256'):
        return None
    kind = image_kind(data)
    return data if kind and art['file'].endswith('.' + kind[0]) else None


def record_art(products, root):
    """Copy each product's image to public/assets and add the two source rows tests/card-art-sources.test.mjs requires."""
    sources_file, notes_file = root / 'public/card-art-sources.json', root / 'public/ASSET-SOURCES.md'
    sources, notes = json.loads(sources_file.read_text()), notes_file.read_text()
    rows = []
    for product, data in products:
        art = product['art']
        (root / 'public/assets' / art['file']).write_bytes(data)
        sources[art['file']] = art['sourceUrl']
        cells = [product['name'], f"assets/{art['file']}", art['pageUrl'], art['sourceUrl'], art['foundIn'], 'unmodified', art['checkedAt'], art['terms']]
        if f"| assets/{art['file']} |" not in notes:
            rows.append('| ' + ' | '.join(re.sub(r'[|\s]+', ' ', c) for c in cells) + ' |\n')
    sources_file.write_text(json.dumps(sources, ensure_ascii=False, indent=2) + '\n')
    if not rows:
        return
    if ART_HEADING not in notes:
        intro = (f'{ART_HEADING}\n\nEach image was read without login from the issuer\'s own public page by `scripts/reservoir_art.py` (curl, no browser), from a host listed in '
                 '`src/data/card-art-hosts.json`, and is stored unmodified as `catalog-<sha256(image URL)[:16]>`. Terms are `unverified` until a person reads them.\n\n'
                 '| Product | File | Product page | Image | Found in | Stored | Checked | Terms |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n\n')
        marks = '# Merchant and programme marks'
        at = notes.find('\n' + marks) + 1
        notes = notes[:at] + intro + notes[at:] if at else notes.rstrip('\n') + '\n\n' + intro
    # Rows go to the end of that section's table.
    start = notes.index(ART_HEADING)
    end = notes.index('\n\n', notes.index('| --- |', start)) + 1
    notes_file.write_text(notes[:end] + ''.join(rows) + notes[end:])


def new_product(rec, res, root):
    """(product, None) when the record shows the issuer lists the card and has issuer art, else (None, reason)."""
    listing, art = rec.get('listing') or {}, rec.get('art') or {}
    sources = rec.get('sources', [])
    i = listing.get('source')
    if not isinstance(i, int) or not 0 <= i < len(sources) or sources[i].get('status') != 'ok' or not sources[i].get('textFile') or not listing.get('quote'):
        return None, 'not in the catalogue; the record does not show an issuer page that lists it (listing.source and listing.quote)'
    file = res / sources[i]['rawDir'] / sources[i]['textFile']
    if not file.exists() or clean(listing['quote']) not in clean(file.read_text(errors='replace')):
        return None, 'not in the catalogue; the listing quote is not on the saved issuer page'
    hosts = hosts_for(rec['bank'], root)
    if not hosts or not allowed(sources[i]['url'], hosts['page']):
        return None, 'not in the catalogue; the listing page is not on a host of this issuer in src/data/card-art-hosts.json'
    if not all(art.get(k) for k in ('file', 'sourceUrl', 'pageUrl', 'foundIn', 'terms', 'checkedAt')) or not art_bytes(art, res, root):
        return None, 'not in the catalogue; listed by the issuer but no usable issuer card art (owner rule 2026-12-22, #1355)'
    if art['terms'] not in ('unverified', 'requires-permission') or art['file'] != art_name(art['sourceUrl'], art['file'].split('.')[-1]) or not allowed(art['pageUrl'], hosts['page']) or not allowed(art['sourceUrl'], hosts['image']):
        return None, 'not in the catalogue; the art record does not follow the catalogue art rules'
    name = rec['name']
    return {'id': rec['id'], 'bank': rec['bank'], 'region': rec['region'], 'name': name, 'aliases': [name], 'currencies': [], 'rewardPrograms': [],
            'art': {'file': art['file'], 'verification': 'issuer-asset', 'sourceUrl': art['sourceUrl'], 'pageUrl': art['pageUrl'], 'checkedAt': art['checkedAt'], 'terms': art['terms'], 'foundIn': art['foundIn']},
            'sourceUrl': sources[i]['url'], 'checkedAt': rec['extractedAt'], 'verification': 'issuer-listed', 'collection': 'not-supported'}, None


def first(seq, test):
    return next((x for x in seq if test(x)), None)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--reservoir', default=str(Path.home() / '.cardybara/reservoir'))
    parser.add_argument('--since', help='import records extracted after this date instead of using the state file')
    parser.add_argument('--date', default=datetime.date.today().isoformat(), help='checkedAt of the batch')
    parser.add_argument('--stage-pages', help='copy the page text each quote came from here, named as curate-card-batch.py --pages expects')
    parser.add_argument('--out', help='batch file to write (default: the next card-batches/batch-NN.json)')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    res = Path(args.reservoir).expanduser()
    base = root / 'src/data/knowledge'
    classified = json.loads((root / 'src/data/earning-categories.json').read_text())['spendCategories']
    products = {p['id']: p for p in json.loads((root / 'src/data/card-products.json').read_text())['products']}
    ruled = {pid for r in json.loads((base / 'rules.json').read_text()) for pid in r['productIds']}
    state_file = res / 'import-state.json'
    state = json.loads(state_file.read_text()) if state_file.exists() else {'imported': {}}
    batch_dir = root / 'docs/knowledge/card-batches'
    number = 1 + max(int(p.stem.split('-')[1]) for p in batch_dir.glob('batch-*.json'))
    out = Path(args.out) if args.out else batch_dir / f'batch-{number:02d}.json'
    checked = args.date
    review_after = (datetime.date.fromisoformat(checked) + datetime.timedelta(days=90)).isoformat()
    stage = Path(args.stage_pages) if args.stage_pages else None
    cards, skipped, imported, added, art_data = [], [], {}, {}, {}

    for path in sorted((res / 'cards').glob('*.json')):
        rec = json.loads(path.read_text())
        pid = rec['id']
        if args.since and rec['extractedAt'] <= args.since:
            continue
        if not args.since and state['imported'].get(pid) == rec['extractedAt']:
            continue
        product = products.get(pid)
        if not product:
            product, why = new_product(rec, res, root)
            if not product:
                skipped.append((pid, why))
                continue
            taken = first([*products.values(), *added.values()], lambda p: isinstance(p.get('art'), dict) and p['art'].get('sourceUrl') == product['art']['sourceUrl'])
            if taken:
                skipped.append((pid, f"not in the catalogue; its art is already the art of {taken['id']}"))
                continue
            added[pid] = product
            art_data[pid] = art_bytes(rec['art'], res, root)
        if not product.get('art'):
            skipped.append((pid, 'no issuer card art (owner rule 2026-12-22, #1355)'))
            continue
        if pid in ruled:
            skipped.append((pid, 'already has rules; a changed page needs a new revision, not a new batch card'))
            continue
        sources = rec['sources']
        main = first(range(len(sources)), lambda i: sources[i].get('status') == 'ok' and sources[i].get('textFile'))
        if main is None:
            skipped.append((pid, 'no readable source page'))
            continue
        texts = {}

        def page_text(i):
            if i not in texts:
                s = sources[i]
                file = res / s['rawDir'] / s['textFile']
                texts[i] = file.read_text(errors='replace') if file.exists() and s.get('status') == 'ok' else ''
            return texts[i]

        def key_of(i):
            return None if i == main else f's{i}'

        used = set()

        def item(verbatim, number_, i):
            """Quote and provenance for a number found in `verbatim`, or None."""
            i = main if i is None or i >= len(sources) else i
            quote = quote_for(verbatim, number_, page_text(i)) if number_ is not None else None
            if not quote:
                return None
            s = sources[i]
            used.add(i)
            ref = {'url': s['url'], 'fetchedAt': s['fetchedAt'], 'sha256': s['sha256'], 'file': f"{s['rawDir']}/{s['textFile']}"}
            return {'quote': quote, 'rawRef': ref, **({'source': key_of(i)} if key_of(i) else {})}

        card = {'id': pid, 'page': f'{pid}-p', 'issuer': rec['bank'], 'url': sources[main]['url'], 'rawRef': {'url': sources[main]['url'], 'fetchedAt': sources[main]['fetchedAt'], 'sha256': sources[main]['sha256'], 'file': f"{sources[main]['rawDir']}/{sources[main]['textFile']}"}}
        notes = []
        for f in rec['fees']:
            label, amount = f.get('label', ''), f.get('amount')
            role = 'additionalFee' if ADDITIONAL.search(label) else 'fee' if re.search(r'annual fee', label, re.I) and not re.search(r'program|turbo|replacement|late|cash advance', label, re.I) else None
            if role and role not in card and amount is not None and f.get('currency'):
                got = item(f.get('verbatim', ''), amount, f.get('source'))
                if got:
                    card[role] = {'amount': amount, 'currency': f['currency'], **got}
        if 'fee' not in card:
            card['feeUnknown'] = True
            notes.append({'zh': '年费未能从已保存的发卡行页面引用，所以未录入。', 'en': 'The annual fee could not be quoted from the saved issuer pages, so it is not recorded.'})
        earning = []
        unclassified = set()
        for e in rec['earning']:
            if e.get('unit') not in UNITS or not isinstance(e.get('rate'), (int, float)):
                continue
            if e.get('label') not in classified:
                # How a spend category is read (merchants, channels) is a judgment; src/data/earning-categories.json holds it.
                unclassified.add(e.get('label'))
                continue
            got = item(e.get('verbatim', ''), e['rate'], e.get('source'))
            if got:
                label = e['label']
                category = first(EARNING_CATEGORIES, lambda kv: kv[0] in label.lower())
                earning.append({'zh': label, 'en': label, 'multiplier': e['rate'], 'unit': e['unit'], 'category': category[1] if category else 'general', **({'cap': e['cap']} if isinstance(e.get('cap'), int) else {}), **got})
        if unclassified:
            notes.append({'zh': '这些赚取类别尚未在 earning-categories.json 分类，所以未录入：' + '；'.join(sorted(unclassified)), 'en': 'These earning categories are not yet classified in earning-categories.json, so they are not recorded: ' + '; '.join(sorted(unclassified))})
        if earning:
            card['earning'] = earning
        credits, keys = [], set()
        for b in rec['benefits']:
            if b.get('kind') != 'credit' or b.get('amount') is None or not b.get('currency'):
                continue
            period = PERIODS.get(b.get('period'))
            if not period:
                if b.get('period') == 'unknown':
                    notes.append({'zh': f"{b['title']}：公布了金额，但已读的发卡行页面（{sources[main]['url']}）没有写明周期，所以未录入。", 'en': f"{b['title']}: the amount is published, but the issuer page read ({sources[main]['url']}) does not state the period, so it is not recorded."})
                continue
            got = item(b.get('verbatim', ''), b['amount'], b.get('source'))
            if not got:
                continue
            key = slug(b['title'])
            while key in keys:
                key += '-2'
            keys.add(key)
            hint = (b.get('categoryHint') or '').lower()
            scenario = first(SCENARIOS, lambda kv: kv[0] in hint)
            summary = f"Published credit of {b['currency']} {b['amount']:,}; the issuer states the period as {b['period']}."
            credits.append({'key': key, 'zh': b['title'], 'en': b['title'], 'noteZh': f"公布抵扣额 {b['currency']} {b['amount']:,}，周期：{PERIOD_ZH[period]}；资格和登记以条款为准。", 'noteEn': summary,
                            'scenario': scenario[1] if scenario else 'card-ownership', 'category': 'credit', 'period': period, 'amount': b['amount'], 'currency': b['currency'],
                            **({'enrollment': b['enrollment'] == 'required'} if b.get('enrollment') in ('required', 'not-required') else {}),
                            'facets': {'form': 'statement-credit', 'unlock': {'type': 'unknown'}},
                            'original': {'lang': LANG.get(rec['region'], 'en-US'), 'title': b['title'], 'summary': summary, 'howToUse': ['Pay with the card, then check the issuer terms.'], 'quotes': []}, **got})
        if credits:
            card['credits'] = credits
        if not (card.get('fee') or earning or credits):
            skipped.append((pid, 'nothing quotes cleanly (no fee, earning rate or credit)'))
            continue
        card['unknown'] = notes + [{'zh': '其余福利、保险和条款留在本机原始资料中，未录入。', 'en': 'The remaining benefits, insurance and terms stay in the local raw snapshot and are not recorded.'}]
        card['extraSources'] = {}
        for i in sorted(used - {main}):
            host = re.sub(r'^https?://(www\.)?', '', sources[i]['url']).split('?')[0]
            card['extraSources'][f's{i}'] = {'page': f'{pid}-s{i}', 'url': sources[i]['url'], 'zh': f"{rec['bank']} · 官方页面 {host[:70]}", 'en': f"{rec['bank']} · official page {host[:70]}"}
        if stage and not args.dry_run:
            stage.mkdir(parents=True, exist_ok=True)
            for i in {main} | used:
                name = card['page'] if i == main else f'{pid}-s{i}'
                (stage / f'{name}.txt').write_text(page_text(i))
        cards.append(card)
        imported[pid] = rec['extractedAt']

    print(f'{len(cards)} cards to import, {len(skipped)} skipped')
    for pid, why in skipped:
        print(f'  skipped {pid}: {why}')
    if not cards or args.dry_run:
        return
    batch = {'batch': number, 'source': 'reservoir', 'checkedAt': checked, 'reviewAfter': review_after, 'programmes': [], 'cards': []}
    selection = json.loads((batch_dir / 'selection.json').read_text())
    new = [added[c['id']] for c in cards if c['id'] in added]
    if new:
        # Same two files the catalogue rebuild reads: the product list and the overrides it re-applies.
        for name in ('card-products.json', 'card-product-overrides.json'):
            f = root / 'src/data' / name
            data = json.loads(f.read_text())
            (data['products'] if isinstance(data, dict) else data).extend(json.loads(json.dumps(new)))
            f.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
        record_art([(p, art_data[p['id']]) for p in new], root)
        print('added to the catalogue (issuer-listed):', ', '.join(p['id'] for p in new))
    for card in cards:
        batch['cards'].append(card)
        if not any(c['id'] == card['id'] for c in selection['cards']):
            selection['cards'].append({'id': card['id'], 'name': (products.get(card['id']) or added[card['id']])['name']})
    selection['method'] += f" {checked} 第{number}批由 scripts/import-reservoir.py 从本机资料库（reservoir）导入已有规则以外的目录卡（未使用 US Credit Card Guide；事实只来自发卡行页面，每条带短引文和 rawRef）。"
    out.write_text(json.dumps(batch, ensure_ascii=False, indent=2) + '\n')
    (batch_dir / 'selection.json').write_text(json.dumps(selection, ensure_ascii=False, indent=2) + '\n')
    state['imported'].update(imported)
    state['lastBatch'] = number
    state_file.write_text(json.dumps(state, indent=2) + '\n')
    print('wrote', out)


if __name__ == '__main__':
    sys.exit(main())
