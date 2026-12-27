// `npm run check:agent:cloud`: the agent suites and the multi-turn eval again, against the hosted agent
// (stl00/Cardybara#210): each turn goes through the extension's client to the gateway's /v1/chat route with a
// scripted streaming provider (tests/helpers/agent-target.mjs). The suites are the test files that import that
// helper, so a new agent test that uses it runs in both modes without a list edit.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {allTests,nodeTestArgs,FILE_LIMIT_MS} from './run-tests.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const suites=allTests(root).filter(f=>/from '\.\/helpers\/agent-target\.mjs'/.test(readFileSync(new URL('../'+f,import.meta.url),'utf8')));
if(suites.length<5){console.error('expected the agent suites to import tests/helpers/agent-target.mjs, found '+suites.length);process.exit(1);}
const env={...process.env,CARDYBARA_AGENT:'cloud'};
// The suites have node's limit per file; the eval is one process, so it gets the same limit here (#1514).
for(const [args,timeout] of [[nodeTestArgs([],suites)],[['scripts/eval-multiturn.mjs','--min=0.9'],FILE_LIMIT_MS]]){
 const r=spawnSync(process.execPath,args,{cwd:root,env,stdio:'inherit',timeout});
 if(r.error)console.error(`${args[0]}: ${r.error.code==='ETIMEDOUT'?`stopped after ${timeout/60000} minutes`:r.error.message}`);
 if(r.status!==0)process.exit(r.status||1);
}
console.log(`cloud agent: ${suites.length} suites and the multi-turn eval passed against /v1/chat`);
