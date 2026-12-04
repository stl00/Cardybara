#!/usr/bin/env python3
"""Annual fee for the Citi / AAdvantage Globe and Business cards from American Airlines' card pages (#790), 2026-12-04.

The citi.com product pages cited by batch 13 fill the fee amount in by script; their signed-out text reads
"Annual fee: ." with no number, and the "Important Pricing & Information" link is a javascript: call, not a URL.
American Airlines' own signed-out card pages for the same two products state the fee in their pricing disclaimer
(read with WebFetch on CHECKED; no browser, no login, no form):

  Globe:    https://creditcards.aa.com/credit-cards/citi-globe-card-american-airlines-direct/
            "The annual fee for this credit card is $350."
  Business: https://creditcards.aa.com/citi-business-card-american-airlines-direct
            "The annual fee for this credit card is $99." (the next sentence waives it for the first 12 months;
            the standard fee is recorded, not the intro year). The terms page creditcards.aa.com/cbaa_standard/
            has the same sentence.

Each card gets a primary fee rule (revision 1, dated CHECKED) citing a new official source for the AA page, its
fee-unknown gap is dropped, and batch 13 records the fee with its source and date. Runs once and offline.
"""
import json
from pathlib import Path

CHECKED, REVIEW_AFTER = '2026-12-04', '2027-03-04'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())

CARDS = {
    'citi-us-citi-aadvantage-globe-card': {
        'amount': 350, 'quote': 'The annual fee for this credit card is $350.',
        'gap': '公开页面的年费金额未渲染，主卡年费未知。',
        'source': {'page': 'aa-citi-globe-card', 'url': 'https://creditcards.aa.com/credit-cards/citi-globe-card-american-airlines-direct/',
                   'zh': 'American Airlines · Citi / AAdvantage Globe 卡片页（含年费）', 'en': 'American Airlines · Citi / AAdvantage Globe card page (with the annual fee)',
                   'tw': 'American Airlines · Citi / AAdvantage Globe 卡片頁（含年費）'},
    },
    'citi-us-citi-aadvantage-business-card': {
        'amount': 99, 'quote': 'The annual fee for this credit card is $99.',
        'gap': '公开页面写明首年免年费，但之后的年费金额未渲染，主卡年费未知。',
        'source': {'page': 'aa-citi-business-card', 'url': 'https://creditcards.aa.com/citi-business-card-american-airlines-direct',
                   'zh': 'American Airlines · Citi / AAdvantage Business 卡片页（含年费）', 'en': 'American Airlines · Citi / AAdvantage Business card page (with the annual fee)',
                   'tw': 'American Airlines · Citi / AAdvantage Business 卡片頁（含年費）'},
    },
}
TITLE, SUMMARY = '主卡年费', '公布标准年费，不代表个人已收取或已获豁免。'
STEPS = ['先核对卡种、当前官方条款和适用条件。', SUMMARY, '个人资格、登记和剩余额度未核实；知识库不代办操作。']


def write(path, data, indent=2):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=indent) + '\n')


def main():
    rules, sources, manifest = (load(base / f) for f in ('rules.json', 'sources.json', 'manifest.json'))
    batch_path = root / 'docs/knowledge/card-batches/batch-13.json'
    batch = load(batch_path)
    i18n_path = root / 'src/i18n/knowledge.json'
    i18n = load(i18n_path)
    for pid, fee in CARDS.items():
        id = f'rule.{pid}.fee-primary'
        if any(r['id'] == id for r in rules):
            raise SystemExit(f'already applied: {id}')
        card = next(c for c in batch['cards'] if c['id'] == pid)
        if not card.get('feeUnknown'):
            raise SystemExit(f'{pid}: expected feeUnknown in batch 13')
        source_id = f'card-{pid}-aa'
        market = next(r['market'] for r in rules if r['id'].startswith(f'rule.{pid}.'))
        sources.append({'id': source_id, 'url': fee['source']['url'], 'title': fee['source']['zh'], 'checkedAt': CHECKED, 'authority': 'official'})
        rules.append({
            'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None, 'status': 'published', 'kind': 'fee',
            'productIds': [pid], 'market': market, 'category': 'fee', 'scenarioIds': ['card-ownership'], 'programmeIds': [],
            'content': {'title': TITLE, 'summary': SUMMARY, 'sourceText': fee['quote'], 'howToUse': STEPS},
            'terms': {'amount': fee['amount'], 'currency': 'USD', 'period': 'annual-fee', 'billingCycle': 'issuer-account-terms', 'cardholderRole': 'primary', 'actualCharge': None},
            'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
            'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': SUMMARY},
            'evidence': {'sourceIds': [source_id], 'checkedAt': CHECKED, 'verification': 'official-summary', 'supports': ['content.summary', 'content.sourceText', 'terms', 'validity'], 'fullTermsReviewed': False},
            'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
            'personalState': 'not-in-public-knowledge',
        })
        gaps = manifest['profileMetadata'][pid]['knowledgeGaps']
        if fee['gap'] not in gaps:
            raise SystemExit(f'{pid}: fee gap not found')
        gaps.remove(fee['gap'])
        # Batch 13: the fee cites the AA page and carries its own date; the other facts keep the batch date.
        rebuilt = {}
        for key, value in card.items():
            if key == 'feeUnknown':
                continue
            rebuilt[key] = value
            if key == 'url':
                rebuilt['extraSources'] = {'aa': {k: v for k, v in fee['source'].items() if k != 'tw'}}
                rebuilt['fee'] = {'amount': fee['amount'], 'currency': 'USD', 'source': 'aa', 'checkedAt': CHECKED, 'quote': fee['quote']}
        rebuilt['unknown'] = [u for u in card['unknown'] if u['zh'] != fee['gap']]
        card.clear()
        card.update(rebuilt)
        for entries in i18n.values():
            entries.pop(fee['gap'], None)
        i18n['en-US'][fee['source']['zh']] = fee['source']['en']
        i18n['zh-TW'][fee['source']['zh']] = fee['source']['tw']
    manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.citi-aadvantage-fees'
    manifest['asOf'] = CHECKED
    write(base / 'rules.json', rules)
    write(base / 'sources.json', sources)
    write(base / 'manifest.json', manifest)
    write(batch_path, batch, indent=1)
    write(i18n_path, i18n)
    print('fees added', len(CARDS))


if __name__ == '__main__':
    main()
