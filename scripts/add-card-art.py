#!/usr/bin/env python3
"""Add issuer card art for catalogue products from a checked list (#1345 and siblings).

  python3 scripts/add-card-art.py scripts/card-art-batches/<batch>.json

The list is written by a person after opening every image. Each entry:
  {"id", "image", "page", "foundIn", "terms", "checkedAt", "crop": [x, y, width, height, canvasWidth, canvasHeight]?}

An entry may carry "sharedFace": <id> when the issuer shows one face for both products (a good-credit,
student or secured variant), and "sourceUrl" when the product's recorded page is gone. WebP is converted to PNG with macOS sips. Page and image must be on the hosts src/data/card-art-hosts.json lists for the issuer, over https. The page must name the
image; only then is the image downloaded, stored unmodified and recorded in every file tests/card-art-sources.test.mjs
checks. Running it again with the same list changes nothing.
"""
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

root = Path(__file__).resolve().parents[1]
MAGIC = {b'\x89PNG': 'png', b'\xff\xd8\xff': 'jpg'}
HEADER = ('| Product | File | Product page | Image | Found in | Stored | Checked | Terms |\n'
          '| --- | --- | --- | --- | --- | --- | --- | --- |')


# The name each issuer's section of public/ASSET-SOURCES.md goes by, where it is not the catalogue's bank name.
SECTIONS = {'BOA': 'Bank of America', 'Barclays': 'Barclays US'}


def fetch(url):
    """The bytes at url. A redirect is followed only when it stays on the same host."""
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder, 'body')
        result = subprocess.run(['curl', '-sS', '--fail', '--location', '--proto', '=https', '--retry', '3', '--retry-all-errors',
                                 '--max-time', '90', '--max-filesize', '5000000', '-o', str(target),
                                 '-w', '%{url_effective}', url], capture_output=True, text=True)
        if result.returncode:
            raise SystemExit(f'{url}: {result.stderr.strip()}')
        if urlsplit(result.stdout).netloc != urlsplit(url).netloc:
            raise SystemExit(f'{url}: redirected to {result.stdout}')
        return target.read_bytes()


def to_png(data):
    """The app ships PNG and JPEG only. sips is part of macOS."""
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, 'in.webp'), Path(folder, 'out.png')
        source.write_bytes(data)
        subprocess.run(['sips', '-s', 'format', 'png', str(source), '--out', str(target)], check=True, capture_output=True)
        return target.read_bytes()


def load(path):
    return json.loads((root / path).read_text())


def save(path, data, indent=2):
    (root / path).write_text(json.dumps(data, indent=indent, ensure_ascii=False) + '\n')


def note_row(notes, bank, checked, line):
    """Put the row at the end of this issuer's table, making the section when it has none."""
    lines = notes.rstrip('\n').split('\n')
    title = f'## Issuer card art, {bank} (checked {checked}'
    start = next((i for i, l in enumerate(lines) if l.startswith(title)), None)
    if start is None:
        raise SystemExit(f'public/ASSET-SOURCES.md: write the "{title}...)" section with its terms first')
    # Replace this product's row in this section only: another issuer may have a product of the same name.
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith('## ')), len(lines))
    row = line.split(' | ')[0] + ' | assets/'
    kept = lines[:start] + [l for l in lines[start:end] if not l.startswith(row)] + lines[end:]
    end = next((i for i in range(start + 1, len(kept)) if kept[i].startswith('## ')), len(kept))
    rows = [i for i in range(start, end) if kept[i].startswith('|')]
    if rows:
        kept.insert(rows[-1] + 1, line)
    else:
        while kept[end - 1] == '':
            end -= 1
        kept[end:end] = ['', *HEADER.split('\n'), line]
    return '\n'.join(kept) + '\n'


def main(batch):
    entries = json.loads(Path(batch).read_text())
    catalogue = load('src/data/card-products.json')
    overrides = load('src/data/card-product-overrides.json')
    sources = load('public/card-art-sources.json')
    backlog = load('src/data/card-art-backlog.json')
    hosts = load('src/data/card-art-hosts.json')
    notes_path = root / 'public/ASSET-SOURCES.md'
    notes = notes_path.read_text()
    products = {p['id']: p for p in catalogue['products']}
    # A product may have several override entries: the one that already speaks of art, else the first.
    by_override = {}
    for o in overrides:
        if o['id'] not in by_override or ('art' in o and 'art' not in by_override[o['id']]):
            by_override[o['id']] = o
    pages = {}
    for entry in entries:
        product = products[entry['id']]
        allowed = hosts.get(product['bank']) or {}
        for key, url in (('page', entry['page']), ('image', entry['image'])):
            parts = urlsplit(url)
            if parts.scheme != 'https' or parts.netloc not in allowed.get(key, []):
                raise SystemExit(f'{entry["id"]}: {url} is not on a listed {key} host of {product["bank"]}')
        page = pages.get(entry['page']) or pages.setdefault(entry['page'], unquote(fetch(entry['page']).decode(errors='replace').replace('\\u002F', '/')))
        if unquote(urlsplit(entry['image']).path) not in page:
            raise SystemExit(f'{entry["id"]}: the page does not name the image')
        data = fetch(entry['image'])
        converted = data[:4] == b'RIFF' and data[8:12] == b'WEBP'
        if converted:
            data = to_png(data)
        ext = next((e for magic, e in MAGIC.items() if data.startswith(magic)), None)
        if not ext:
            raise SystemExit(f'{entry["id"]}: not a PNG or JPEG')
        name = f'catalog-{hashlib.sha256(entry["image"].encode()).hexdigest()[:16]}.{ext}'
        # The same picture at another address is still the same picture, so faces are compared by their bytes.
        def same(p):
            if p['id'] == entry['id'] or not p.get('art'):
                return False
            path = root / 'public/assets' / p['art']['file']
            return path.is_file() and path.read_bytes() == data
        others = {p['id'] for p in products.values() if same(p) and p['art'].get('sharedFace') != entry['id']}
        # One face for two products only when the list says so: the issuer shows it for both of them.
        face = entry.get('sharedFace')
        if face and not same(products[face]):
            raise SystemExit(f'{entry["id"]}: {face} does not show this image')
        if any(i != face and products[i]['art'].get('sharedFace') != face for i in others) or (others and not face):
            raise SystemExit(f'{entry["id"]}: another product already uses this image: {sorted(others)}')
        (root / 'public/assets' / name).write_bytes(data)
        art = {'file': name, 'verification': 'issuer-asset', 'sourceUrl': entry['image'], 'pageUrl': entry['page'],
               'foundIn': entry['foundIn'], 'checkedAt': entry['checkedAt'], 'terms': entry['terms']}
        if entry.get('crop'):
            x, y, width, height, canvas_width, canvas_height = entry['crop']
            art['crop'] = {'canvasWidth': canvas_width, 'canvasHeight': canvas_height, 'x': x, 'y': y,
                           'width': width, 'height': height}
        if face:
            art['sharedFace'] = face
        product['art'] = art
        if entry['id'] not in by_override:
            by_override[entry['id']] = {'id': entry['id']}
            overrides.append(by_override[entry['id']])
        by_override[entry['id']]['art'] = art
        sources[name] = entry['image']
        backlog = [i for i in backlog if i != entry['id']]
        stored = 'converted WebP to PNG, pixels unchanged' if converted else 'unmodified'
        stored += ', cropped when shown' if entry.get('crop') else ''
        if entry.get('sourceUrl'):  # the recorded product page is gone and this one replaces it
            for record in (product, by_override[entry['id']]):
                record['sourceUrl'], record['checkedAt'] = entry['sourceUrl'], entry['checkedAt']
        notes = note_row(notes, SECTIONS.get(product['bank'], product['bank']), entry['checkedAt'],
                         f'| {product["name"]} | assets/{name} | {entry["page"]} | {entry["image"]} | {entry["foundIn"]} | '
                         f'{stored} | {entry["checkedAt"]} | {entry["terms"]} |')
        print(entry['id'], name, len(data))
    save('src/data/card-products.json', catalogue)
    save('src/data/card-product-overrides.json', overrides)
    save('public/card-art-sources.json', sources)
    save('src/data/card-art-backlog.json', backlog, indent=1)
    notes_path.write_text(notes)


if __name__ == '__main__':
    main(sys.argv[1])
