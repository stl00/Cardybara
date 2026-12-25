// Guard (#1185): every assistant tool's widest result stays under 80% of one chat message (MAX_MESSAGE_CHARS), or the
// tool sits on the dated exemption list below. A result over the limit is replaced by result_too_large in the agent loop
// (#709), so the model gets nothing for the call. Same shape as tests/eval-tool-coverage.test.mjs (#483). Offline only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {agentTools, runWalletTool} from '../src/walletAgent.js';
import {MAX_MESSAGE_CHARS} from '../src/chatProtocol.js';
import {validToolResult} from '../src/cloudProtocol.js';
import {context} from '../evals/fixtures.mjs';

export const BAR = Math.floor(MAX_MESSAGE_CHARS * 0.8);
const LANGUAGES = ['en', 'zh-CN'];
// Each tool's widest calls: no optional arguments, required ones filled with a broad value.
const WIDEST_CALLS = {
  choose_card: [{}],
  find_benefits: [{query: 'benefits'}],
  get_card_rules: [{kind: 'fee'}, {kind: 'earning-rate'}, {kind: 'transfer-relationship'}],
  convert_points: [{}, {points: 50000}],
  query_credits: [{}],
  find_protections: [{}],
  plan_flight: [{airline: 'Delta'}],
  plan_stay: [{programme: 'Hilton', nights: 3}],
  plan_trip: [{airline: 'Delta', programme: 'Hilton', nights: 3}],
  points_accounts: [{}],
  bilt_housing_points: [{housingPayments: [3000, 500], everydaySpend: 2000, accountOpenedOn: '2026-03-01', legacyElection: false}],
  list_cards: [{}],
  closed_cards: [{}],
};
// Dated exemptions {tool, reason, issue, since}: allowed only with an open issue number. Remove an entry when the tool is under the bar.
const EXEMPTIONS = []; // #1176 trimmed find_protections (src/planBounds.js fitProtections), so none is exempted now
const OPEN_ISSUES = new Set(); // the issues above are open; drop a number when its issue closes

const registry = agentTools.map(t => t.function.name);
const sizeOf = (tool, args, language, wallet = context) => {
  const result = runWalletTool({id: 'c1', type: 'function', function: {name: tool, arguments: JSON.stringify(args)}}, {...wallet, language});
  return {chars: JSON.stringify(result).length, valid: validToolResult(result)};
};

// Problem lines for a tool list, a map of widest sizes (tool -> max chars, or array/object results) and exemptions.
export function problems(tools, calls, measure, exemptions, openIssues = OPEN_ISSUES) {
  const out = [];
  for (const tool of tools) {
    const list = calls[tool];
    if (!list?.length) { out.push(`${tool} has no widest-call entry`); continue; }
    let widest = 0, invalid = false;
    for (const args of list) for (const language of LANGUAGES) {
      const m = measure(tool, args, language);
      widest = Math.max(widest, m.chars); invalid ||= !m.valid;
    }
    const exempt = exemptions.some(e => e.tool === tool), over = widest >= BAR;
    if (invalid && !exempt) out.push(`${tool} gives a result validToolResult rejects`);
    if (over && !exempt) out.push(`${tool} widest result ${widest} chars is over ${BAR} and has no exemption`);
    if (!over && exempt) out.push(`${tool} is under ${BAR} (${widest}) but still exempted`);
  }
  for (const e of exemptions) {
    if (!tools.includes(e.tool)) out.push(`exemption for unknown tool ${e.tool}`);
    if (!openIssues.has(e.issue)) out.push(`exemption for ${e.tool} names issue ${e.issue}, which is not open`);
  }
  return out;
}

const cache = new Map();
const real = (tool, args, language) => {
  const key = JSON.stringify([tool, args, language]);
  if (!cache.has(key)) cache.set(key, sizeOf(tool, args, language));
  return cache.get(key);
};

test('every assistant tool stays under 80% of one message on the whole-catalogue wallet, or has a dated exemption', () => {
  assert.ok(context.cards.length > 100, 'whole-catalogue wallet');
  assert.deepEqual(problems(registry, WIDEST_CALLS, real, EXEMPTIONS), []);
});

test('each exemption names its tool, reason, open issue number and date', () => {
  for (const e of EXEMPTIONS) {
    assert.ok(e.reason.length > 20 && /^\d{4}-\d{2}-\d{2}$/.test(e.since) && Number.isSafeInteger(e.issue), JSON.stringify(e));
  }
});

test('negative control: a tool over the bar with no exemption fails, and passes with one', () => {
  const fake = (tool, args, language) => tool === 'find_protections' ? {chars: BAR + 1, valid: true} : real(tool, args, language);
  const found = problems(registry, WIDEST_CALLS, fake, EXEMPTIONS);
  assert.deepEqual(found, [`find_protections widest result ${BAR + 1} chars is over ${BAR} and has no exemption`]);
  const exempt = [{tool: 'find_protections', issue: 1176, since: '2026-12-17', reason: 'a synthetic exemption for this control'}];
  assert.deepEqual(problems(registry, WIDEST_CALLS, fake, exempt, new Set([1176])), []);
});

test('negative control: a fake tool with a 50,000-character result fails, a stale exemption fails', () => {
  const fake = (tool, args, language) => tool === 'fake_tool' ? {chars: 50000, valid: true} : real(tool, args, language);
  const calls = {...WIDEST_CALLS, fake_tool: [{}]};
  assert.deepEqual(problems([...registry, 'fake_tool'], calls, fake, EXEMPTIONS), [`fake_tool widest result 50000 chars is over ${BAR} and has no exemption`]);
  const stale = [...EXEMPTIONS, {tool: 'list_cards', issue: 1176, since: '2026-12-17', reason: 'stale exemption for a small tool'}];
  assert.deepEqual(problems(registry, WIDEST_CALLS, real, stale, new Set([1176])), [`list_cards is under ${BAR} (${real('list_cards', {}, 'en').chars}) but still exempted`]);
  assert.deepEqual(problems(registry, WIDEST_CALLS, real, [...EXEMPTIONS, {tool: 'list_cards', issue: 5, reason: 'x'}]).filter(p => p.includes('not open')), ['exemption for list_cards names issue 5, which is not open']);
});

test('negative control: a tool added to the registry without calls fails', () => {
  assert.deepEqual(problems([...registry, 'new_tool'], WIDEST_CALLS, real, EXEMPTIONS), ['new_tool has no widest-call entry']);
});
