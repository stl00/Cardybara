// Every assistant tool must appear at all four eval levels (the held-out level since #1253), or sit on the dated exemption list below (#483).
// Offline: the tool name in an evals/fixtures.mjs case (comments ignored). Live: a case named in evals/live/config.json
// whose expectTool/expectTools/expectAllTools has the tool. Multi-turn: a dialogue whose expect.tool is the tool.
// Held-out: a case in evals/holdout/cases.mjs for the tool (a toolCases entry, or one of the v1 case groups).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {agentTools} from '../src/walletAgent.js';
import {liveCases} from '../evals/fixtures.mjs';
import {dialogues} from '../evals/multiturn/dialogues.mjs';
import * as held from '../evals/holdout/cases.mjs';

const LEVELS = ['offline', 'live', 'multiturn', 'holdout'];
// Dated exemptions: {tool, level, reason, issue, since}. Today's gaps for the points and trip tools were closed by
// #481 (live) and #482 (multi-turn), so what is left is the tool no user question chooses (#564 gave find_benefits and plan_stay their live slots; #813 covered plan_trip). Remove an entry when it is covered.
const EXEMPTIONS = [
  // #1386: the offline cases (evals/bilt-housing-case.mjs, in fixtures.mjs) are in; the other three levels are the follow-up #1482.
  ...['live', 'multiturn', 'holdout'].map(level => ({tool: 'bilt_housing_points', level, issue: 1482, since: '2026-12-25',
    reason: 'New in #1386; its live, multi-turn and held-out cases are the follow-up #1482. Unit tests and the offline cases cover it meanwhile.'})),
  // #1220: the offline cases (evals/closed-card-case.mjs) and the live case closed-card-reapply (fixtures.mjs) are in; multi-turn and held-out wait for the eligibility rules (#1218) and functions (#1219), which the answers will quote.
  ...['multiturn', 'holdout'].map(level => ({tool: 'closed_cards', level, issue: 1220, since: '2026-12-25',
    reason: 'New in #1220; its multi-turn and held-out cases come with the rule-backed answers once #1218 and #1219 merge. Offline and live cases cover it meanwhile.'})),
  ...LEVELS.map(level => ({tool: 'list_cards', level, issue: 'by design', since: '2026-11-17',
    reason: 'Reads the wallet for the model before other tools; no user question is answered by it alone, so no case can expect it.'})),
];

const registry = agentTools.map(t => t.function.name);
const config = JSON.parse(readFileSync(new URL('../evals/live/config.json', import.meta.url), 'utf8'));
const fixtureSource = readFileSync(new URL('../evals/fixtures.mjs', import.meta.url), 'utf8')
  .split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');

const liveTools = liveCases.filter(c => config.cases.includes(c.id))
  .flatMap(c => [c.expectTool, ...(c.expectTools || []), ...(c.expectAllTools || [])]);
const evidence = {
  offline: tool => new RegExp(`\\b${tool}\\b`).test(fixtureSource),
  live: tool => liveTools.includes(tool),
  multiturn: tool => dialogues.some(d => d.expect?.tool === tool),
  // Held-out (#1253): the four tools frozen in v1 by their case groups, every later tool by a toolCases entry.
  holdout: tool => ({find_benefits: held.retrievalCases, choose_card: held.decisionCases, query_credits: held.planCases, get_card_rules: held.publicRuleCases})[tool]?.length > 0
    || held.toolCases.some(c => c.tool === tool),
};

// Problem lines for a tool list, an evidence map and an exemption list.
export function problems(tools, has, exemptions) {
  const out = [];
  for (const tool of tools) for (const level of LEVELS) {
    const covered = has[level](tool), exempt = exemptions.some(e => e.tool === tool && e.level === level);
    if (!covered && !exempt) out.push(`${tool} has no ${level} case and no exemption`);
    if (covered && exempt) out.push(`${tool} is covered at ${level} but still exempted`);
  }
  for (const e of exemptions) if (!tools.includes(e.tool)) out.push(`exemption for unknown tool ${e.tool}`);
  return out;
}

test('every assistant tool has an offline case, a live case, a multi-turn dialogue and a held-out case, or a dated exemption', () => {
  assert.ok(registry.length >= 9);
  assert.deepEqual(problems(registry, evidence, EXEMPTIONS), []);
});

test('each exemption names its tool, level, reason, issue and date', () => {
  for (const e of EXEMPTIONS) {
    assert.ok(LEVELS.includes(e.level), e.level);
    assert.ok(e.reason.length > 20 && /^\d{4}-\d{2}-\d{2}$/.test(e.since) && (typeof e.issue === 'number' || e.issue === 'by design'), JSON.stringify(e));
  }
});

test('negative control: a tool added without a case or exemption fails, and so does a stale exemption', () => {
  const added = [...registry, 'new_tool'];
  assert.deepEqual(problems(added, evidence, EXEMPTIONS), LEVELS.map(l => `new_tool has no ${l} case and no exemption`));
  assert.deepEqual(problems(added, evidence, [...EXEMPTIONS, {tool: 'new_tool', level: 'live'}]).filter(p => p.startsWith('new_tool is')), []);
  const stale = [...EXEMPTIONS, {tool: 'choose_card', level: 'live', issue: 1}];
  assert.deepEqual(problems(registry, evidence, stale), ['choose_card is covered at live but still exempted']);
  assert.deepEqual(problems(registry, evidence, [{tool: 'gone_tool', level: 'live'}]).filter(p => p.includes('gone_tool')), ['exemption for unknown tool gone_tool']);
});
