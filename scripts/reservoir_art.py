#!/usr/bin/env python3
"""Give discovered reservoir cards their listing evidence and issuer card art (#1427, part of #1239).

Weekly, before scripts/import-reservoir.py:

  python3 scripts/reservoir_art.py                      # every discovered card that is not in the catalogue yet
  python3 scripts/reservoir_art.py <card-id>...         # only these
  python3 scripts/reservoir_art.py <card-id> --image <url>   # a person picked the image; it must be on a saved page

For each card it reads the issuer pages already saved under <reservoir>/raw and writes into cards/<id>.json:

  "listing": {"source": <index into sources>, "quote": "<the line of that page that names the card>"}
  "art": {"file", "sourceUrl", "pageUrl", "foundIn", "terms": "unverified", "checkedAt", "sha256"}

and saves the image as <reservoir>/art/<file>. The importer copies it into the repo. Only the image is requested from the
network, over https, signed out, without following redirects, and only from the hosts src/data/card-art-hosts.json lists
for that issuer. A new host is added to that file by hand, after checking that it is the issuer's.

Nothing is guessed. A listing is a saved issuer HTML page whose title names the card, or that has a line with only the
card's name. Art is the only image whose alt or title text is the card's name and that has a card's proportions, PNG or JPEG. No
image, several that fit, a promotional picture that needs a crop, or a refused request leaves the card without
art, so the importer does not add it (#1355); the reason is printed.
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit

root = Path(__file__).resolve().parents[1]
UA = 'Mozilla/5.0'
MAX_BYTES = 5_000_000
# Words an issuer adds to or leaves out of a card's name without meaning another card.
GENERIC = {'the', 'card', 'cards', 'credit', 'a', 'an', 'image', 'picture', 'of', 'art', 'front'}
# Network words matter only when the card's own name uses one: "Cheers Visa Signature" is not "Cheers Visa Infinite".
NETWORK = {'visa', 'mastercard', 'world'}


def hosts_for(bank, repo=root):
    return json.loads((repo / 'src/data/card-art-hosts.json').read_text()).get(bank)


def allowed(url, hosts):
    """https on exactly one of the listed hosts, default port, no user info."""
    parts = urlsplit(url)
    return parts.scheme == 'https' and parts.netloc.lower() in hosts


def art_name(source_url, ext):
    return f'catalog-{hashlib.sha256(source_url.encode()).hexdigest()[:16]}.{ext}'


def words(text):
    text = re.sub(r'[®™℠†‡*]|\((?:r|tm|sm)\)', '', text.lower())
    return [w for w in re.findall(r'[^\W_]+\+?', text) if w not in GENERIC]


def same_card(text, name, bank):
    """True when `text` is the card's name and nothing else; the issuer's name may be there or not."""
    issuer = set(words(bank)) - {'us', 'hk', 'ca', 'uk'} | ({'american', 'express'} if bank.startswith('Amex') else set())
    ignored = issuer | (set() if NETWORK & set(words(name)) else NETWORK)
    strip = lambda t: [w for w in words(t) if w not in ignored]
    return bool(strip(name)) and strip(text) == strip(name)


def image_kind(data):
    """('png'|'jpg', width, height), or None for anything else."""
    if data[:8] == b'\x89PNG\r\n\x1a\n' and len(data) >= 24:
        return ('png',) + struct.unpack('>II', data[16:24])
    if data[:3] != b'\xff\xd8\xff':
        return None
    i = 2
    while i + 9 <= len(data) and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xFF:
            i += 1
            continue
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack('>HH', data[i + 5:i + 9])
            return 'jpg', width, height
        i += 2 + struct.unpack('>H', data[i + 2:i + 4])[0]
    return None


def card_shaped(width, height):
    # A bank card is 1.586:1, either way up. A 16:9 promotional picture (1.78) needs a crop, which a person measures.
    long, short = max(width, height), min(width, height)
    return long >= 160 and short > 0 and 1.45 <= long / short <= 1.72


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.title, self.images, self._in_title = '', [], False
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        a = {k: v or '' for k, v in attrs}
        if tag == 'title' and not self.title:
            self._in_title = True
        if tag == 'img':
            src = next((a[k] for k in ('data-src', 'src') if a.get(k) and not a[k].startswith('data:')), None)
            if src:
                self.images.append((src.strip(), a.get('alt', ''), a.get('title', '')))

    def handle_endtag(self, tag):
        if tag == 'title':
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def saved_pages(rec, res, hosts):
    """(source index, source, parsed html, text) for each readable HTML page saved from the issuer's own host."""
    for i, s in enumerate(rec.get('sources', [])):
        if s.get('status') != 'ok' or not s.get('textFile') or not s.get('rawDir') or not allowed(s.get('url') or '', hosts['page']):
            continue
        text = res / s['rawDir'] / s['textFile']
        html = text.with_suffix('.html')
        if not text.exists() or not html.exists():
            continue
        # A page that redirected somewhere else is not the issuer's page.
        manifest = text.parent / 'manifest.json'
        entries = json.loads(manifest.read_text()) if manifest.exists() else []
        final = next((m.get('finalUrl') for m in reversed(entries) if m.get('textFile') == s['textFile']), None)
        # fetch.py may leave part of the content type ("charset=utf-8 ") in front of the address.
        if final and not allowed(final.split()[-1], hosts['page']):
            continue
        yield i, s, Page(html.read_text(errors='replace')), text.read_text(errors='replace')


def find_listing(name, bank, pages):
    for i, _, page, text in pages:
        lines = [re.sub(r'\s+', ' ', line).strip() for line in text.splitlines()]
        title = re.sub(r'\s+', ' ', page.title).strip()
        titled = any(same_card(part, name, bank) for part in re.split(r'\s*[|–—:]\s*|\s+-\s+', title))
        quote_ = title if titled and title in lines else next((x for x in lines if same_card(x, name, bank)), None)
        if quote_ and len(quote_.split()) <= 22 and len(quote_) <= 300:
            return {'source': i, 'quote': quote_}
    return None


def absolute(src, page_url):
    # The address as a request sends it: joined to the page, spaces and non-ASCII escaped, no fragment.
    return quote(urljoin(page_url, src).split('#')[0], safe="%/:=&?~+!$,;'@()*[]")


def find_images(name, bank, pages, picked=None):
    """{image url: (page url, where it was found)}: images named exactly like the card, or the one a person picked."""
    found = {}
    for _, s, page, _ in pages:
        for src, alt, title in page.images:
            url = absolute(src, s['url'])
            label = next(((k, v) for k, v in (('alt', alt), ('title', title)) if same_card(v, name, bank)), None)
            if picked and url == picked:
                found.setdefault(url, (s['url'], 'image on the product page, picked by hand'))
            elif label and not picked:
                shown = re.sub(r'[|\s]+', ' ', label[1]).strip()
                found.setdefault(url, (s['url'], f"img {label[0]}='{shown}'"))
    return found


def download(url):
    """The image bytes, or raises ValueError with the reason."""
    p = subprocess.run(['curl', '-sS', '--proto', '=https', '--max-time', '60', '--max-filesize', str(MAX_BYTES), '-A', UA,
                        '-w', '\n%{http_code}', '--', url], capture_output=True)
    body, _, code = p.stdout.rpartition(b'\n')
    if p.returncode or code != b'200':
        raise ValueError(f"the image request failed (HTTP {code.decode(errors='replace') or 'none'}, curl {p.returncode})")
    if len(body) > MAX_BYTES:
        raise ValueError('the image is too large')
    return body


def card_image(url, bank, hosts, used):
    """(bytes, extension) of an image that can be this card's art, or raises ValueError with the reason."""
    if not allowed(url, hosts['image']):
        raise ValueError(f'the image host is not in card-art-hosts.json for {bank}')
    if url in used:
        raise ValueError('another product already uses this image')
    data = download(url)
    kind = image_kind(data)
    if not kind:
        raise ValueError('the image is not a PNG or JPEG')
    if not card_shaped(*kind[1:]):
        raise ValueError(f'the image is {kind[1]}x{kind[2]}, not a card on its own')
    return data, kind[0]


def prepare(rec, res, hosts, used, today, picked=None):
    """Fill rec['listing'] and rec['art']; returns the reasons for what is still missing."""
    name, bank = rec['name'], rec['bank']
    pages = list(saved_pages(rec, res, hosts))
    if not pages:
        return ['no readable HTML page saved from ' + ', '.join(hosts['page'])]
    problems = []
    if not rec.get('listing'):
        listing = find_listing(name, bank, pages)
        if listing:
            rec['listing'] = listing
        else:
            problems.append('no saved issuer page is titled with the card name or lists it on its own line')
    if rec.get('art') and not picked:
        return problems
    images = find_images(name, bank, pages, picked)
    if not images:
        if picked:
            return problems + ['the picked image is not on a saved page']
        maybe = sorted({u for _, s, page, _ in pages for src, _, _ in page.images for u in [absolute(src, s['url'])] if 'card' in u.rsplit('/', 1)[-1].lower() and allowed(u, hosts['image'])})
        return problems + ['no image on the saved pages is named like the card' + (f"; look at these and pass the right one with --image: {', '.join(maybe[:5])}" if maybe else '')]
    if len(images) > 5:
        return problems + [f'{len(images)} images are named like the card; pass the right one with --image']
    good, bad = [], []
    for url, (page_url, where) in sorted(images.items()):
        try:
            data, ext = card_image(url, bank, hosts, used)
            good.append((url, page_url, where, data, ext))
        except ValueError as e:
            bad.append(f'{e}: {url}')
    if len(good) != 1:
        return problems + ([f"{len(good)} different images look like the card, pass the right one with --image: {', '.join(g[0] for g in good)}"] if good else bad)
    url, page_url, where, data, ext = good[0]
    file = art_name(url, ext)
    (res / 'art').mkdir(exist_ok=True)
    (res / 'art' / file).write_bytes(data)
    used.add(url)
    rec['art'] = {'file': file, 'sourceUrl': url, 'pageUrl': page_url, 'foundIn': where, 'terms': 'unverified', 'checkedAt': today, 'sha256': hashlib.sha256(data).hexdigest()}
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('ids', nargs='*')
    parser.add_argument('--reservoir', default=str(Path.home() / '.cardybara/reservoir'))
    parser.add_argument('--image', help='for one card: the image a person picked from a saved issuer page')
    parser.add_argument('--date', default=datetime.date.today().isoformat(), help='checkedAt of the art')
    args = parser.parse_args()
    if args.image and len(args.ids) != 1:
        parser.error('--image needs exactly one card id')
    res = Path(args.reservoir).expanduser()
    catalogue = {p['id'] for p in json.loads((root / 'src/data/card-products.json').read_text())['products']}
    records = {f: json.loads(f.read_text()) for f in sorted((res / 'cards').glob('*.json'))}
    unknown = set(args.ids) - {r['id'] for r in records.values()}
    if unknown:
        parser.error('no reservoir record for ' + ', '.join(sorted(unknown)))
    used = set(json.loads((root / 'public/card-art-sources.json').read_text()).values())
    used |= {r['art']['sourceUrl'] for r in records.values() if r.get('art') and not (args.image and r['id'] in args.ids)}
    for file, rec in records.items():
        if rec.get('origin') != 'discovered' or rec['id'] in catalogue or (args.ids and rec['id'] not in args.ids):
            continue
        before = json.dumps(rec)
        hosts = hosts_for(rec['bank'])
        problems = prepare(rec, res, hosts, used, args.date, args.image) if hosts else [f"no hosts recorded for {rec['bank']} in src/data/card-art-hosts.json"]
        if json.dumps(rec) != before:
            # Replace in one step: a stopped run never leaves half a record.
            tmp = file.with_suffix('.tmp')
            tmp.write_text(json.dumps(rec, ensure_ascii=False, indent=1) + '\n')
            os.replace(tmp, file)
        print(f"{rec['id']}: " + ('; '.join(problems) if problems else 'listing and art recorded'))


if __name__ == '__main__':
    sys.exit(main())
