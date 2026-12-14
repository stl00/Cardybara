#!/usr/bin/env python3
"""Record the protections the Barclays US public product pages name (#727), checked 2026-12-02.

Runs once and offline. Source: a signed-out WebFetch of each of the 28 Barclays product pages already in sources.json
(batch 22) on 2026-12-02. Quotes are fragments as WebFetch returned them, not checked against a saved copy; no Guide to
Benefits was read (the Wyndham Earner Business page says one is sent after approval and links none), so the rule stays
`official-summary`.
Found: Wyndham Rewards Earner Business: extended warranty (basis and limits not stated).
Every other page names only $0 fraud liability (not a protection coverage type, so no rule) or no protection at all:
  JetBlue, Plus, Premier, Business; Wyndham Earner, Plus, Premier; Emirates Skywards Premium and Rewards; AARP Travel
  and Essential; Upromise; GM Rewards and Business; Barnes & Noble; Capital Vacations; RCI Elite; Gap, Old Navy,
  Banana Republic, Athleta; Xbox; Barclays View: fraud liability only.  Miles & More, Frontier, Breeze Easy, Carnival:
  no protection named.
Nothing is copied from a sibling card.

Needs opencc-python-reimplemented on PYTHONPATH.
"""
import importlib.util
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import i18n_catalog  # noqa: E402

spec = importlib.util.spec_from_file_location('curate_card_batch', Path(__file__).resolve().parent / 'curate-card-batch.py')
batch_script = importlib.util.module_from_spec(spec)
spec.loader.exec_module(batch_script)

CHECKED, REVIEW_AFTER = '2026-12-02', '2027-03-02'
root = Path(__file__).resolve().parents[1]
base = root / 'src/data/knowledge'
load = lambda p: json.loads(p.read_text())
write = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
rules, sources, manifest = (load(base / f) for f in ('rules.json', 'sources.json', 'manifest.json'))
tr = i18n_catalog.load(root)


def txt(zh, en):
    tr['en-US'].setdefault(zh, en)
    tr['zh-TW'].setdefault(zh, batch_script.traditional(zh))
    return zh


NOTE_ZH = '官网产品页仅列出名称，金额上限、除外责任和理赔条件须查完整保障指南。'
HOW_ZH = '该条目仅为官网产品页摘要；核对完整保障指南、承保方、除外责任和所需证明后再判断。'
HOW_EN = 'This is a summary of the official product page; the Guide to Benefits controls. Check the exclusions, eligibility and claim requirements before relying on it.'
PID = 'barclays-us-wyndham-rewards-earner-business-card'
CARDS = {PID: ['Extended Warranty protection provides valuable features that help you manage, use, and extend the warranties']}
ZH = f'产品页列出延长保修（Extended Warranty）保障，称可帮助管理、使用并延长符合资格商品的保修；页面未写明主要还是次要保障。{NOTE_ZH}'
EN = 'The product page lists Extended Warranty protection, which it says helps manage, use and extend the warranties on eligible purchases. It does not say whether the coverage is primary or secondary, and states no limit.'
for s in sources:
    if s['id'] == 'card-' + PID:
        s['checkedAt'] = CHECKED
made = 0
for pid, quotes in CARDS.items():
    source, id = 'card-' + pid, f'rule.{pid}.extended-warranty'
    if any(r['id'] == id for r in rules):
        raise SystemExit(f'already applied: {id}')
    market = next(r['market'] for r in rules if r['id'] == f'rule.{pid}.fee-primary')
    rules.append({
        'id': id, 'revision': 1, 'revisionId': f'{id}@{CHECKED}.1', 'supersedes': None,
        'status': 'published', 'kind': 'benefit', 'productIds': [pid], 'market': market, 'category': 'protection',
        'scenarioIds': ['shopping'], 'programmeIds': [],
        'content': {'title': '延长保修', 'summary': txt(ZH, EN), 'howToUse': [ZH, txt(HOW_ZH, HOW_EN)], 'translatedFrom': 'en-US'},
        'original': {'lang': 'en-US', 'title': 'Extended Warranty', 'summary': EN, 'howToUse': [HOW_EN],
                     'quotes': [{'sourceId': source, 'text': q} for q in quotes]},
        'terms': {'category': 'protection', 'period': 'event-based', 'amount': None, 'currency': None,
                  'coverage': {'type': 'extended-warranty', 'basis': None, 'requiresCardPayment': None, 'exclusions': []}},
        'validity': {'effectiveFrom': None, 'effectiveThrough': None, 'enrollBy': None},
        'conditions': {'coverage': 'partial', 'all': [], 'unparsedText': ZH},
        'evidence': {'sourceIds': [source], 'checkedAt': CHECKED, 'verification': 'official-summary',
                     'supports': ['content.summary', 'terms', 'validity'], 'fullTermsReviewed': False},
        'review': {'checkedAt': CHECKED, 'reviewAfter': REVIEW_AFTER, 'state': 'reviewed-summary'},
        'personalState': 'not-in-public-knowledge',
    })
    made += 1
manifest['snapshotId'] = f'cardybara-public-knowledge-{CHECKED}.barclays-protections-1'
manifest['asOf'] = CHECKED
write(base / 'rules.json', rules)
write(base / 'sources.json', sources)
write(base / 'manifest.json', manifest)
i18n_catalog.save(root, tr, 'knowledge')
print('rules added', made)
