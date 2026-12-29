#!/usr/bin/env python3
"""Report what the card reservoir adds to or contradicts in the published rules (#1429, part of #1239).

Local read only: no network, no model call, and it never writes rules.json. For every reservoir record whose
product has current published rules it compares the annual fees, the credits and promos with an amount, and
the lounge / status / hotel-programme benefits with those rules (a credit or promo with no stated amount has
nothing to compare and is left out), and labels each item:

  same       a current rule already holds it
  differs    a likely matching rule exists, but amount, currency, period or enrollment differs (both shown)
  missing    no matching rule
  unclear    more than one candidate, no period, or the page it came from was not `ok`; never resolved by a guess

Amounts are compared per redemption period: a yearly total recorded for a monthly, quarterly or half-yearly credit
equals the rule's per-period amount (or its annualMaximum). Only current revisions count: the highest revision of
each rule id, and only when it is published (not superseded, not withdrawn). A promo whose stated end date has
passed is ignored, not reported missing.

  python3 scripts/reservoir-diff.py --out /path/to/reservoir-diff.json      # Markdown summary on stdout

The JSON lists, per item: product id, rule id, both values, source URL, `rawRef` and one short quote (the importer's
limits: 22 words, 300 characters). It is a review list; a new revision stays a separate, reviewed data PR.
"""
import argparse
import datetime
import importlib.util
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

root = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location('import_reservoir', root / 'scripts/import-reservoir.py')
imp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(imp)
clean, quote_for, slug, first, ADDITIONAL, PERIODS = imp.clean, imp.quote_for, imp.slug, imp.first, imp.ADDITIONAL, imp.PERIODS
QUOTE_WORDS, QUOTE_CHARS = imp.QUOTE_WORDS, imp.QUOTE_CHARS

PER_YEAR = {'calendar-month': 12, 'calendar-quarter': 4, 'calendar-half-year': 2, 'calendar-year': 1, 'account-anniversary': 1}
RULE_CATEGORY = {'credit': ('credit', 'promo'), 'promo': ('promo', 'credit'), 'lounge': ('lounge',), 'status': ('membership', 'spend-unlock'), 'hotel-program': ('hotel-service', 'membership')}
GENERIC = set('a an and or the of for to up per on at in with your you card cards credit credits annual yearly year monthly quarterly statement benefit benefits offer welcome bonus access complimentary free membership program programme status points miles bonus extra additional get earn'.split())
END_WORDS = r'(?:until|through|thru|expires?|expiring|ends?|ending|before|by|valid\s+(?:to|until|through))'
DATE_FORMS = ('%B %d, %Y', '%b %d, %Y', '%B %d %Y', '%b %d %Y', '%d %B %Y', '%d %b %Y', '%Y-%m-%d')
DATE_RE = re.compile(END_WORDS + r'\s+(?:on\s+)?([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4}|\d{4}-\d{2}-\d{2})', re.I)


def current_rules(rules):
    """The highest revision of every rule id, when that revision is published."""
    latest = {}
    for r in rules:
        if r['id'] not in latest or r['revision'] > latest[r['id']]['revision']:
            latest[r['id']] = r
    by_product = defaultdict(list)
    for r in latest.values():
        if r['status'] == 'published':
            for pid in r['productIds']:
                by_product[pid].append(r)
    return by_product


def tokens(text):
    return {w for w in re.findall(r'[a-z][a-z0-9]{2,}', (text or '').lower()) if w not in GENERIC}


def rule_tokens(r):
    tail = r['id'].split('.', 3)[-1] if r['id'].count('.') >= 2 else ''
    return tokens(' '.join([(r.get('original') or {}).get('title', ''), tail.replace('-', ' ').replace('.', ' '), str(r['terms'].get('partner') or '')]))


def title_score(title, r, own=frozenset()):
    # Words of the card's own name say nothing about which benefit a title is.
    a, b = tokens(title) - own, rule_tokens(r) - own
    return len(a & b) / min(len(a), len(b)) if a and b else 0.0


def end_date(benefit):
    for k in ('endDate', 'validThrough', 'expires', 'endsOn'):
        if benefit.get(k):
            return str(benefit[k])[:10]
    dates = []
    for m in DATE_RE.finditer(benefit.get('verbatim') or ''):
        text = m.group(1).replace('.', '')
        for form in DATE_FORMS:
            try:
                dates.append(datetime.datetime.strptime(text, form).date().isoformat())
                break
            except ValueError:
                pass
    return max(dates) if dates else None


def amount_same(a, period, rule):
    """True when reservoir amount `a` (stated for `period`, or as a yearly total of it) is what the rule holds."""
    t = rule['terms']
    r, rp = t.get('amount'), t.get('period')
    if a is None or r is None:
        return False
    nb, nr = PER_YEAR.get(period), PER_YEAR.get(rp)
    if nb and nr:
        cap = t.get('annualMaximum')
        return a * nb == r * nr or a == r * nr or (cap is not None and (a == cap or a * nb == cap))
    return a == r and (period == rp or (period not in PER_YEAR and rp not in PER_YEAR))


def short_quote(verbatim, number, page_text):
    """At most 22 words / 300 characters of the issuer's wording, found on the saved page; None when the page is not there."""
    if not page_text:
        return None
    if number is not None:
        got = quote_for(verbatim or '', number, page_text)
        if got:
            return got
    page = clean(page_text)
    for sentence in re.split(r'(?<=[.!?])\s+', clean(verbatim or '')):
        words = sentence.split()[:QUOTE_WORDS]
        quote = ' '.join(words)
        while len(quote) > QUOTE_CHARS and words:
            words.pop()
            quote = ' '.join(words)
        if len(words) >= 3 and quote and quote in page:
            return quote
    return None


def values(b):
    return {k: b.get(k) for k in ('amount', 'currency', 'period', 'enrollment') if b.get(k) is not None}


def rule_values(r):
    t = r['terms']
    out = {k: t.get(k) for k in ('amount', 'currency', 'period', 'annualMaximum') if t.get(k) is not None}
    if 'requiresEnrollment' in t:
        out['enrollment'] = 'required' if t['requiresEnrollment'] else 'not-required'
    return out


def diff_card(rec, rules, res, today):
    """Rows for one record against the current rules of its product."""
    sources = rec.get('sources', [])
    main = first(range(len(sources)), lambda i: sources[i].get('status') == 'ok' and sources[i].get('textFile'))
    cache = {}

    def page(i):
        if i not in cache:
            s = sources[i]
            file = res / s['rawDir'] / s['textFile'] if s.get('textFile') else None
            cache[i] = file.read_text(errors='replace') if s.get('status') == 'ok' and file and file.exists() else ''
        return cache[i]

    def provenance(item):
        i = item.get('source')
        i = main if not isinstance(i, int) or not 0 <= i < len(sources) else i
        if i is None:
            return None, 'no readable source page'
        s = sources[i]
        if not page(i):
            return None, f"source page was not readable (status {s.get('status')})"
        ref = {'url': s['url'], 'fetchedAt': s.get('fetchedAt'), 'sha256': s.get('sha256'), 'file': f"{s['rawDir']}/{s['textFile']}"}
        return (i, ref), None

    def row(kind, title, item, outcome, reason, rule=None, ref=None, quote=None):
        return {'productId': rec['id'], 'issuer': rec['bank'], 'kind': kind, 'title': title, 'outcome': outcome, 'reason': reason, 'ruleId': rule['id'] if rule else None,
                'reservoir': values(item), 'rule': rule_values(rule) if rule else None, 'sourceUrl': ref['url'] if ref else None, 'rawRef': ref, 'quote': quote}

    own = tokens(rec.get('name', '')) | tokens(rec['id'].replace('-', ' '))
    rows = []
    fee_rules = [r for r in rules if r['kind'] == 'fee' and r['terms'].get('period') == 'annual-fee']
    seen = set()
    for f in rec.get('fees', []):
        label = f.get('label', '')
        role = 'additional' if ADDITIONAL.search(label) else 'primary' if re.search(r'annual fee', label, re.I) and not re.search(r'program|turbo|replacement|late|cash advance', label, re.I) else None
        if not role or role in seen:
            continue
        seen.add(role)
        got, why = provenance(f)
        ref = got[1] if got else None
        if f.get('amount') is None or not f.get('currency'):
            rows.append(row('fee', label, f, 'unclear', 'the record states no amount or currency', ref=ref))
            continue
        if not got:
            rows.append(row('fee', label, f, 'unclear', why))
            continue
        quote = short_quote(f.get('verbatim'), f['amount'], page(got[0]))
        cands = [r for r in fee_rules if r['terms'].get('cardholderRole', 'primary') == role]
        hit = first(cands, lambda r: r['terms'].get('amount') == f['amount'] and r['terms'].get('currency') == f['currency'])
        if hit:
            rows.append(row('fee', label, f, 'same', 'a current rule holds this fee', hit, ref, quote))
        elif not cands:
            rows.append(row('fee', label, f, 'missing', f'no current {role} annual fee rule', None, ref, quote))
        elif len(cands) > 1:
            rows.append(row('fee', label, f, 'unclear', 'more than one candidate fee rule', None, ref, quote))
        else:
            rows.append(row('fee', label, f, 'differs', 'amount or currency differs', cands[0], ref, quote))

    for b in rec.get('benefits', []):
        kind = b.get('kind')
        if kind not in RULE_CATEGORY or (kind in ('credit', 'promo') and b.get('amount') is None):
            continue
        title = b.get('title', '')
        if kind == 'promo':
            end = end_date(b)
            if end and end < today:
                continue
        got, why = provenance(b)
        ref = got[1] if got else None
        if not got:
            rows.append(row(kind, title, b, 'unclear', why))
            continue
        quote = short_quote(b.get('verbatim'), b.get('amount'), page(got[0]))
        pool = [r for r in rules if r['kind'] == 'benefit' and r['category'] in RULE_CATEGORY[kind]]
        scored = sorted(((title_score(title, r, own), r) for r in pool), key=lambda x: -x[0])
        titled = [r for s, r in scored if s >= 0.5]
        if kind in ('credit', 'promo'):
            if b.get('period') in (None, 'unknown'):
                rows.append(row(kind, title, b, 'unclear', 'the record states no period', None, ref, quote))
                continue
            period = PERIODS.get(b['period'], b['period'])
            same = lambda r: r['terms'].get('currency') == b.get('currency') and amount_same(b['amount'], period, r)
            exact = [r for r in titled if same(r)]
            if exact:
                rows.append(row(kind, title, b, 'same', 'a current rule holds this amount for the period', exact[0], ref, quote))
            elif not titled:
                by_amount = [r for r in pool if same(r)]
                if len(by_amount) == 1:
                    rows.append(row(kind, title, b, 'same', 'a current rule holds this amount for the period (matched by amount)', by_amount[0], ref, quote))
                elif by_amount:
                    rows.append(row(kind, title, b, 'unclear', 'more than one rule holds this amount', None, ref, quote))
                else:
                    rows.append(row(kind, title, b, 'missing', 'no matching rule', None, ref, quote))
            elif len(titled) > 1:
                rows.append(row(kind, title, b, 'unclear', 'more than one candidate rule', None, ref, quote))
            else:
                rows.append(row(kind, title, b, 'differs', 'amount, currency or period differs', titled[0], ref, quote))
        else:
            # Presence only: lounge, status or hotel programme.
            best = [r for s, r in scored if s >= 0.5 and s == scored[0][0]]
            if len(best) > 1:
                rows.append(row(kind, title, b, 'unclear', 'more than one candidate rule', None, ref, quote))
            elif best:
                enroll = rule_values(best[0]).get('enrollment')
                if b.get('enrollment') in ('required', 'not-required') and enroll and enroll != b['enrollment']:
                    rows.append(row(kind, title, b, 'differs', 'enrollment differs', best[0], ref, quote))
                else:
                    rows.append(row(kind, title, b, 'same', 'a current rule covers this benefit', best[0], ref, quote))
            else:
                rows.append(row(kind, title, b, 'missing', 'no matching rule', None, ref, quote))
    return rows


def summary(rows, skipped):
    outcomes = ('same', 'differs', 'missing', 'unclear')
    table = defaultdict(Counter)
    for r in rows:
        table[r['issuer']][r['outcome']] += 1
    lines = ['# Reservoir vs published rules', '', '| Issuer | ' + ' | '.join(outcomes) + ' |', '| --- | ' + ' | '.join('---:' for _ in outcomes) + ' |']
    for issuer in sorted(table):
        lines.append(f'| {issuer} | ' + ' | '.join(str(table[issuer][o]) for o in outcomes) + ' |')
    total = Counter(r['outcome'] for r in rows)
    lines.append('| **Total** | ' + ' | '.join(f'**{total[o]}**' for o in outcomes) + ' |')
    lines += ['', f'{len({r["productId"] for r in rows})} cards compared; {skipped} records skipped (no current published rules).']
    return '\n'.join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--reservoir', default=str(Path.home() / '.cardybara/reservoir'))
    parser.add_argument('--rules', default=str(root / 'src/data/knowledge/rules.json'))
    parser.add_argument('--out', required=True, help='JSON review list to write')
    parser.add_argument('--today', default=datetime.date.today().isoformat(), help='date used to tell an expired promo')
    args = parser.parse_args(argv)
    res = Path(args.reservoir).expanduser()
    by_product = current_rules(json.loads(Path(args.rules).read_text()))
    rows, skipped = [], 0
    for path in sorted((res / 'cards').glob('*.json')):
        rec = json.loads(path.read_text())
        rules = by_product.get(rec['id'])
        if not rules:
            skipped += 1
            continue
        rows += diff_card(rec, rules, res, args.today)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({'generatedAt': args.today, 'counts': dict(Counter(r['outcome'] for r in rows)), 'items': rows}, ensure_ascii=False, indent=2) + '\n')
    print(summary(rows, skipped))


if __name__ == '__main__':
    sys.exit(main())
