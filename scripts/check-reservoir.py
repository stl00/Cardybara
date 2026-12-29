#!/usr/bin/env python3
"""Check that the card reservoir's verbatim text and sources match the saved issuer pages (#1430, part of #1239).

Local read only: no network, no model call. Nothing is written unless --fix-source is given.

  python3 scripts/check-reservoir.py                      # the whole reservoir
  python3 scripts/check-reservoir.py <card-id> [<card-id>...]
  python3 scripts/check-reservoir.py --reservoir DIR      # default ~/.cardybara/reservoir

Per item in `fees`, `earning`, `benefits` and `transferPartners`:
  no-verbatim      the item has no `verbatim` text
  no-source        `source` is missing, not an index into `sources`, or points at a page that is not `ok`
  wrong-source     the text is an exact substring of another saved page of the card, not of its own `source`
  whitespace-only  not an exact substring, but equal to a saved page once whitespace is normalised
  not-found        on no saved page of the card, even with whitespace normalised
Per source with status `ok`:
  source-text-missing, source-raw-missing, source-sha-mismatch (the saved page bytes do not match `sha256`)
Per record (values from SPEC.md): bad-kind, bad-period, bad-enrollment, bad-amount (not null or a number), benefit-amount-zero (a benefit with amount 0: check it is
not an unknown amount), credit-unknown-period-no-gap (a credit with period "unknown" and no line in `gaps` naming it).

The output is counts, then one line per finding: card id, section[index], reason. It never prints issuer text.
Exit 1 when there is any not-found, no-source, wrong-source, no-verbatim or source-* finding (so a scheduled run can
stop on it); whitespace-only and record-level findings are reported but exit 0.

--fix-source sets a missing or wrong `source` only when the exact text is on exactly one saved page of that card; it
changes nothing else, and refuses to rewrite a record file it cannot reproduce byte for byte. Off by default.
"""
import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

SECTIONS = ('fees', 'earning', 'benefits', 'transferPartners')
KINDS = {'credit', 'status', 'lounge', 'insurance', 'promo', 'hotel-program', 'transfer', 'other'}
PERIODS = {'calendar-year', 'card-year', 'monthly', 'quarterly', 'semi-annual', 'one-time', 'ongoing', 'unknown'}
ENROLLMENTS = {'required', 'not-required', 'unknown'}
FAIL = {'not-found', 'no-source', 'wrong-source', 'no-verbatim', 'source-text-missing', 'source-raw-missing', 'source-sha-mismatch'}


def squash(s):
    return ' '.join(s.split())


def text_path(res, s):
    """The saved text file of a source: next to its rawDir, or (some records) a path relative to the reservoir."""
    t = s.get('textFile')
    if not isinstance(t, str) or not t:
        return None
    for p in (res / str(s.get('rawDir') or '') / t, res / t):
        if p.is_file():
            return p
    return None


def load_pages(res, rec, findings, cid):
    """pages[i] = saved text of source i, or None when the source is not `ok` or unreadable."""
    pages = []
    for i, s in enumerate(rec.get('sources') or []):
        page = None
        if isinstance(s, dict) and s.get('status') == 'ok':
            p = text_path(res, s)
            if p is None:
                findings.append((cid, f'sources[{i}]', 'source-text-missing'))
            else:
                page = p.read_text(encoding='utf-8', errors='replace')
                raw = next((p.with_suffix(e) for e in ('.html', '.pdf') if p.with_suffix(e).is_file()), None)
                if raw is None:
                    findings.append((cid, f'sources[{i}]', 'source-raw-missing'))
                elif hashlib.sha256(raw.read_bytes()).hexdigest() != s.get('sha256'):
                    findings.append((cid, f'sources[{i}]', 'source-sha-mismatch'))
        pages.append(page)
    return pages


def check_item(cid, section, i, item, pages, findings, fixes):
    where = f'{section}[{i}]'
    v = item.get('verbatim')
    if not isinstance(v, str) or not v.strip():
        findings.append((cid, where, 'no-verbatim'))
        return
    src = item.get('source')
    valid = isinstance(src, int) and not isinstance(src, bool) and 0 <= src < len(pages) and pages[src] is not None
    if valid and v in pages[src]:
        return
    exact = [j for j, p in enumerate(pages) if p is not None and j != src and v in p]
    if valid:
        if exact:
            findings.append((cid, where, 'wrong-source'))
            if len(exact) == 1:
                fixes.append((section, i, exact[0]))
        elif any(p is not None and squash(v) in squash(p) for p in pages):
            findings.append((cid, where, 'whitespace-only'))
        else:
            findings.append((cid, where, 'not-found'))
        return
    findings.append((cid, where, 'no-source'))
    if len(exact) == 1:
        fixes.append((section, i, exact[0]))
    elif not exact:
        if any(p is not None and squash(v) in squash(p) for p in pages):
            findings.append((cid, where, 'whitespace-only'))
        else:
            findings.append((cid, where, 'not-found'))


def check_record_values(cid, rec, findings):
    gaps = [g.lower() for g in rec.get('gaps') or [] if isinstance(g, str)]
    for i, b in enumerate(rec.get('benefits') or []):
        w = f'benefits[{i}]'
        if b.get('kind') not in KINDS:
            findings.append((cid, w, 'bad-kind'))
        if b.get('period') not in PERIODS:
            findings.append((cid, w, 'bad-period'))
        if b.get('enrollment') not in ENROLLMENTS:
            findings.append((cid, w, 'bad-enrollment'))
        a = b.get('amount')
        if a is not None and (isinstance(a, bool) or not isinstance(a, (int, float))):
            findings.append((cid, w, 'bad-amount'))
        elif a == 0:
            findings.append((cid, w, 'benefit-amount-zero'))
        title = b.get('title')
        if b.get('kind') == 'credit' and b.get('period') == 'unknown':
            if not (isinstance(title, str) and title.strip() and any(title.strip().lower() in g for g in gaps)):
                findings.append((cid, w, 'credit-unknown-period-no-gap'))
    for section in ('fees', 'earning', 'transferPartners'):
        for i, it in enumerate(rec.get(section) or []):
            a = it.get('amount')
            if a is not None and (isinstance(a, bool) or not isinstance(a, (int, float))):
                findings.append((cid, f'{section}[{i}]', 'bad-amount'))


def apply_fixes(path, rec, fixes):
    """Set `source` on the listed items, only if the file round-trips unchanged otherwise. Returns True if written."""
    original = path.read_text(encoding='utf-8')
    for indent in (2, 1, 4, None):
        if json.dumps(rec, ensure_ascii=False, indent=indent) + ('\n' if original.endswith('\n') else '') == original:
            break
    else:
        return False
    for section, i, j in fixes:
        rec[section][i]['source'] = j
    path.write_text(json.dumps(rec, ensure_ascii=False, indent=indent) + ('\n' if original.endswith('\n') else ''), encoding='utf-8')
    return True


def run(res, ids, fix=False):
    findings, fixed, skipped, items = [], 0, 0, 0
    files = sorted((res / 'cards').glob('*.json')) if not ids else [res / 'cards' / f'{i}.json' for i in ids]
    for path in files:
        cid = path.stem
        try:
            rec = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            findings.append((cid, 'record', 'record-unreadable'))
            continue
        pages = load_pages(res, rec, findings, cid)
        fixes = []
        for section in SECTIONS:
            for i, it in enumerate(rec.get(section) or []):
                items += 1
                check_item(cid, section, i, it, pages, findings, fixes)
        check_record_values(cid, rec, findings)
        if fix and fixes:
            if apply_fixes(path, rec, fixes):
                fixed += len(fixes)
            else:
                skipped += len(fixes)
    return findings, items, len(files), fixed, skipped


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('cards', nargs='*', help='card ids (default: every record)')
    ap.add_argument('--reservoir', default=str(Path.home() / '.cardybara/reservoir'))
    ap.add_argument('--fix-source', action='store_true', help='fill a missing or wrong source when the exact text is on exactly one saved page')
    a = ap.parse_args(argv)
    res = Path(a.reservoir)
    for c in a.cards:
        if not (res / 'cards' / f'{c}.json').is_file():
            print(f'unknown card id: {c}', file=sys.stderr)
            return 2
    findings, items, nrec, fixed, skipped = run(res, a.cards, a.fix_source)
    counts = Counter(r for _, _, r in findings)
    print(f'records: {nrec}  items: {items}  findings: {len(findings)}')
    for r in sorted(counts):
        print(f'  {r}: {counts[r]}')
    if a.fix_source:
        print(f'fixed-source: {fixed}  not-rewritten: {skipped}')
    for cid, where, reason in findings:
        print(f'{cid} {where} {reason}')
    return 1 if any(r in FAIL for _, _, r in findings) else 0


if __name__ == '__main__':
    sys.exit(main())
