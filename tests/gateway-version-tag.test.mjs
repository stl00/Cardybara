// The gateway's Worker version tag (#854): computed from the checked-out commit, passed to wrangler on upload, read back
// in the weekly report and alert issues. No network, no deploy.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {plan,run,versionTag,treeTag,TAG_MAX_BYTES} from '../scripts/gateway-release.mjs';
import {commitOf,describeVersion,TAG} from '../gateway/src/release.js';
import {reportBody,previousWeek} from '../gateway/src/weekly.js';
import {incidentBody} from '../gateway/src/alerts.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const SHA='0123456789abcdef0123456789abcdef01234567',ID='0a1b2c3d-1111-4222-8333-444455556666';
const fakeGit=(status)=>a=>a[0]==='rev-parse'?SHA+'\n':status;

test('the tag is the 12-hex commit id, plus -dirty for uncommitted changes',()=>{
 assert.equal(versionTag(SHA,false),'0123456789ab');
 assert.equal(versionTag(SHA.toUpperCase()+'\n',true),'0123456789ab-dirty');
 assert.equal(treeTag({git:fakeGit('')}),'0123456789ab');
 assert.equal(treeTag({git:fakeGit(' M gateway/src/weekly.js\n')}),'0123456789ab-dirty');
 for(const bad of ['','HEAD','0123456789a','0123456789abg'])assert.throws(()=>versionTag(bad,false),/not a commit id/);
 assert.ok(Buffer.byteLength('0123456789ab-dirty')<=TAG_MAX_BYTES);
 for(const t of ['0123456789ab','0123456789ab-dirty'])assert.ok(TAG.test(t),'the Worker accepts what the script makes');
});

test('upload --dry-run shows the tag passed to wrangler and runs nothing',()=>{
 const p=plan(['upload','--dry-run'],{tag:()=>'0123456789ab-dirty'});
 const args=p.steps[0].run[1];
 assert.deepEqual(args.slice(args.indexOf('--tag'),args.indexOf('--tag')+2),['--tag','0123456789ab-dirty']);
 assert.ok(args.includes('upload'));
 const calls=[],lines=[];
 run(p,{exec:(...a)=>calls.push(a),log:l=>lines.push(l)});
 assert.equal(calls.length,0);
 assert.match(lines.join('\n'),/\[dry run\] Upload a new Worker version tagged 0123456789ab-dirty .*\n {2}\$ npx .*versions upload --tag 0123456789ab-dirty /);
});

test('the real script prints the tree tag and an upload dry run carries it',()=>{
 const tag=spawnSync('node',['scripts/gateway-release.mjs','tag'],{cwd:root,encoding:'utf8'});
 assert.equal(tag.status,0,tag.stderr);
 const t=tag.stdout.trim();assert.match(t,/^[0-9a-f]{12}(-dirty)?$/);
 const up=spawnSync('node',['scripts/gateway-release.mjs','upload','--dry-run'],{cwd:root,encoding:'utf8'});
 assert.equal(up.status,0,up.stderr);
 assert.match(up.stdout,new RegExp(`versions upload --tag ${t} `));
});

test('only a tag of the commit shape is shown; anything else is untagged',()=>{
 assert.equal(describeVersion({id:ID,tag:'0123456789ab'}),`${ID} (commit 0123456789ab)`);
 assert.equal(describeVersion({id:ID,tag:'0123456789ab-dirty'}),`${ID} (commit 0123456789ab-dirty)`);
 for(const tag of [undefined,'','v1.0.1','012345','0123456789AB','0123456789ab-clean','abc def 0123456789ab','<b>0123456789ab</b>','0'.repeat(41)])
  assert.equal(describeVersion({id:ID,tag}),`${ID} (untagged)`,String(tag));
 assert.equal(commitOf('012345'),null);assert.equal(commitOf('0123456'),'0123456');
 assert.equal(describeVersion(undefined),'unknown (untagged)');
 assert.equal(describeVersion({id:'not a version',tag:'0123456789ab'}),'unknown (commit 0123456789ab)');
});

test('the weekly report names the running version and its commit',()=>{
 const week=previousWeek(Date.parse('2026-12-02T10:07:00Z')),spend={micros:0,budgetMicros:0,month:'2026-12',monthTurns:0};
 const f={turns:0,errors:0,repaired:0,fallbacks:0,modelCalls:0,errorCodes:[],push:{runs:0,sent:0,failed:0,expired:0},routes:[],versions:[ID],cumulative:0};
 assert.match(reportBody(week,f,spend,{id:ID,tag:'0123456789ab'}),new RegExp(`Worker versions seen: ${ID}\nRunning version: ${ID} \\(commit 0123456789ab\\)`));
 assert.match(reportBody(week,f,spend,{id:ID}),new RegExp(`Running version: ${ID} \\(untagged\\)`));
 const bad=reportBody(week,f,spend,{id:ID,tag:'see https://example.test'});
 assert.match(bad,new RegExp(`Running version: ${ID} \\(untagged\\)`));assert.ok(!bad.includes('example.test'));
 assert.match(reportBody(week,f,spend),/Running version: unknown \(untagged\)/);
});

test('alert issue bodies show the commit next to the version id',()=>{
 const result={signal:'errors',figures:{}};
 assert.match(incidentBody(result,{id:ID,tag:'0123456789ab-dirty'},'2026-12-02T10:07:00.000Z'),new RegExp(`Worker version: ${ID} \\(commit 0123456789ab-dirty\\)`));
 assert.match(incidentBody(result,{id:ID,tag:'release candidate'},'t'),new RegExp(`Worker version: ${ID} \\(untagged\\)`));
 assert.match(incidentBody(result,ID,'t'),new RegExp(`Worker version: ${ID} \\(untagged\\)`));
 assert.match(incidentBody(result,undefined,'t'),/Worker version: unknown \(untagged\)/);
});
