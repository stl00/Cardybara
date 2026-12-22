// The connector's one guarded write verb, add_offer (stl00/Cardybara#1230): synthetic offer pages with decoys, the
// wrong card, moved and renamed buttons, challenges and navigation; pace and cap on a fake clock; the recipe kill
// switch. Synthetic merchants, cards and values only; every signing key is generated here and thrown away.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ADD_OFFER_PACE,ADD_OFFER_VERIFY,ACTION_LOG_KEY,ACTION_LOG_MAX,addOfferInPage,createActionLog,runAddOffers,validateAddOffer} from '../extension-next/offer-add.js';
import {PROVIDERS} from '../extension-next/providers.js';
import {PACKAGED_RECIPES} from '../extension-next/recipes-packaged.js';
import {STEP_TYPES,WRITE_VERBS,allowList,payloadProblems,writeAllowed} from '../extension-next/recipe-core.js';
import {createRecipes,RECIPES_PATH} from '../extension-next/recipes.js';

// ---- a tiny DOM: tag, .class and [attr=value] compounds, comma lists, descendant search only ----
const el=(tag,{cls=[],attrs={},text='',hidden=false,onClick=null}={},children=[])=>{
 const e={tagName:tag.toUpperCase(),classList:cls,attrs,ownText:text,hidden,children,disabled:!!attrs.disabled,clicks:0,
  getAttribute:k=>k in attrs?String(attrs[k]):null,getClientRects:()=>hidden?[]:[{}],
  click(){e.clicks++;onClick?.(e);},
  querySelectorAll:q=>descendants(e).filter(d=>matches(d,q))};
 Object.defineProperty(e,'innerText',{get:()=>[e.ownText,...e.children.map(c=>c.innerText)].filter(Boolean).join(' ')});
 return e;
};
const descendants=e=>e.children.flatMap(c=>[c,...descendants(c)]);
const compound=(e,c)=>{
 const m=c.trim().match(/^([a-z]*)((?:\.[\w-]+)*)((?:\[[\w-]+=["']?[^\]"']*["']?\])*)$/i);
 if(!m)throw new SyntaxError(c);
 if(m[1]&&e.tagName!==m[1].toUpperCase())return false;
 if(m[2]&&!m[2].split('.').filter(Boolean).every(k=>e.classList.includes(k)))return false;
 return [...m[3].matchAll(/\[([\w-]+)=["']?([^\]"']*)["']?\]/g)].every(([,k,v])=>e.getAttribute(k)===v);
};
const matches=(e,q)=>q.split(',').some(c=>compound(e,c));

const SEL={card:'.selected-card',row:'.offer',merchant:'.merchant',value:'.value',add:'button.add',added:'.added',challenge:'.challenge'};
const PREFIX='Add to card offer: ';
const CARD='Synthetic Gold ...0000';

// A synthetic offers page. `bank` is its state; a click on a row's Add button marks the row added after `lag` re-reads.
function syntheticBank({rows,card=CARD,href='https://bank.test/offers',mutate=()=>{},lag=0,onClick}={}){
 const bank={rows:rows.map(r=>({...r})),card,href,challenge:false,clicks:[],reads:0};
 const build=()=>{
  const offers=bank.rows.map(r=>{
   const kids=[el('span',{cls:['merchant'],text:r.merchant}),el('span',{cls:['value'],text:r.valueText})];
   if(r.status==='added'&&r.shownAt<=bank.reads)kids.push(el('span',{cls:['added'],text:'Added'}));
   else kids.push(el('button',{cls:['add'],attrs:{'aria-label':PREFIX+r.merchant},onClick:()=>{bank.clicks.push(r.merchant);r.status='added';r.shownAt=bank.reads+lag+1;onClick?.(bank,r);}}));
   return el('div',{cls:['offer']},kids);
  });
  const body=el('body',{},[el('h2',{cls:['selected-card'],text:bank.card}),el('main',{},offers)]);
  if(bank.challenge)body.children.push(el('div',{cls:['challenge'],text:'Verify it is you'}));
  mutate(body,bank);
  return body;
 };
 const run=async args=>{
  bank.reads++;
  globalThis.document=build();globalThis.location={href:bank.href};
  try{return addOfferInPage(args);}finally{delete globalThis.document;delete globalThis.location;}
 };
 return {bank,page:{run}};
}
const offer=(merchant,valueText='Spend $10, get $2 back')=>({merchant,valueText});
const available=(...names)=>names.map(n=>({...offer(n),status:'available'}));
const request=(...names)=>({type:'add_offer',bank:'Amex US',cardId:'amex-card-a',offers:names.map(n=>offer(n))});
const memory=()=>{const data={};return {data,get:async k=>({[k]:data[k]}),set:async o=>{Object.assign(data,o);}};};
// A fake clock: sleep only moves time forward and records how long each wait was.
const clock=(t=Date.parse('2030-06-01T12:00:00Z'))=>{const waits=[];return {waits,now:()=>t,sleep:async ms=>{waits.push(ms);t+=ms;},tick:ms=>{t+=ms;}};};
const io=(page,extra={})=>{const c=extra.clock||clock();const log=extra.log||createActionLog(memory());const paused=[];
 return {paused,c,log,io:{page,sel:SEL,addPrefix:PREFIX,cardLabel:CARD,writeAllowed:()=>true,pause:(b,r)=>paused.push([b,r]),log,now:c.now,sleep:c.sleep,random:()=>0.5,...extra}};};

test('a chosen offer is clicked once and reported added only after the re-read shows it added',async()=>{
 const {bank,page}=syntheticBank({rows:available('Shop A','Shop B','Shop C'),lag:2});
 const {io:o,log}=io(page);
 const out=await runAddOffers(request('Shop A','Shop C'),o);
 assert.deepEqual(out.results.map(r=>r.result),['added','added']);
 assert.equal(out.stopped,null);assert.equal(out.paused,false);
 assert.deepEqual(bank.clicks,['Shop A','Shop C'],'Shop B was not chosen and is never clicked');
 const entries=await log.get();
 assert.deepEqual(entries.map(e=>[e.merchant,e.result,e.clicked]),[['Shop A','added',true],['Shop C','added',true]]);
 for(const e of entries)assert.deepEqual(Object.keys(e).sort(),['at','bank','cardId','clicked','merchant','result'],'only these fields are logged');
});

test('an offer already added is not clicked again; one not listed is skipped, not guessed',async()=>{
 const rows=[...available('Shop A'),{...offer('Shop B'),status:'added',shownAt:0}];
 const {bank,page}=syntheticBank({rows});
 const out=await runAddOffers(request('Shop B','Shop Z','Shop A'),io(page).io);
 assert.deepEqual(out.results.map(r=>r.result),['already_added','not_listed','added']);
 assert.deepEqual(bank.clicks,['Shop A']);
});

test('a click the re-read does not confirm is "not_confirmed", never "added", and stops the batch',async()=>{
 const {bank,page}=syntheticBank({rows:available('Shop A','Shop B'),onClick:(b,r)=>{r.status='available';}});
 const {io:o,c}=io(page);
 const out=await runAddOffers(request('Shop A','Shop B'),o);
 assert.deepEqual(out.results.map(r=>r.result),['not_confirmed','not_attempted']);
 assert.equal(out.stopped,'not_confirmed');assert.deepEqual(bank.clicks,['Shop A']);
 assert.equal(c.waits.filter(w=>w===ADD_OFFER_VERIFY.waitMs).length,ADD_OFFER_VERIFY.tries,'it re-read the set number of times');
});

test('decoys, the wrong card, a moved or renamed button: no click, structure_changed or wrong_card, batch stops',async()=>{
 const rowOf=(body,name)=>body.children[1].children.find(r=>r.children[0].ownText===name);
 const cases={
  // A second control inside the row (say a "Remove" or another merchant's add) is a decoy: refuse, do not pick one.
  'decoy button in the row':[b=>{rowOf(b,'Shop A').children.push(el('button',{cls:['add'],attrs:{'aria-label':PREFIX+'Shop B'}}));},'structure_changed'],
  'button renamed':[b=>{rowOf(b,'Shop A').children[2].attrs['aria-label']='Enroll now';},'structure_changed'],
  'button moved out of the row':[b=>{const r=rowOf(b,'Shop A');b.children[1].children.push(r.children.pop());},'structure_changed'],
  'add control is not a button':[b=>{const r=rowOf(b,'Shop A');r.children[2]=el('a',{cls:['add'],attrs:{'aria-label':PREFIX+'Shop A'}});r.children[2].tagName='A';r.children[2].classList=['add'];},'structure_changed'],
  'button disabled':[b=>{const btn=rowOf(b,'Shop A').children[2];btn.disabled=true;},'structure_changed'],
  'wrong card selected':[b=>{b.children[0].ownText='Synthetic Blue ...1111';},'wrong_card'],
  'two cards shown':[b=>{b.children.push(el('h2',{cls:['selected-card'],text:CARD}));},'wrong_card'],
  'card heading gone':[b=>{b.children[0].hidden=true;},'structure_changed'],
 };
 for(const [name,[mutate,result]] of Object.entries(cases)){
  const {bank,page}=syntheticBank({rows:available('Shop A','Shop B'),mutate});
  const {io:o,paused}=io(page);
  const out=await runAddOffers(request('Shop A','Shop B'),o);
  assert.deepEqual(bank.clicks,[],name+': nothing is clicked');
  assert.deepEqual(out.results.map(r=>r.result),[result,'not_attempted'],name);
  assert.equal(out.stopped,result,name);assert.deepEqual(paused,[],name+': not a pause reason');
 }
 // Two identical rows: ambiguous, skipped without a click; the rest of the batch goes on.
 const {bank,page}=syntheticBank({rows:[...available('Shop A','Shop A'),...available('Shop B')]});
 const out=await runAddOffers(request('Shop A','Shop B'),io(page).io);
 assert.deepEqual(out.results.map(r=>r.result),['ambiguous','added']);assert.deepEqual(bank.clicks,['Shop B']);
});

test('a decoy outside the chosen row is never clicked',async()=>{
 const decoys=[];
 const {bank,page}=syntheticBank({rows:available('Shop A'),mutate:b=>{const d=el('button',{cls:['add'],attrs:{'aria-label':PREFIX+'Shop A'}});decoys.push(d);b.children.push(d);}});
 const out=await runAddOffers(request('Shop A'),io(page).io);
 assert.deepEqual(out.results.map(r=>r.result),['added']);assert.deepEqual(bank.clicks,['Shop A']);
 assert.ok(decoys.every(d=>d.clicks===0));
});

test('a challenge, an error or a page that moved stops the batch and pauses the bank',async()=>{
 // Challenge before the first click.
 let s=syntheticBank({rows:available('Shop A','Shop B')});s.bank.challenge=true;
 let r=io(s.page);let out=await runAddOffers(request('Shop A','Shop B'),r.io);
 assert.deepEqual(out.results.map(x=>x.result),['challenge','not_attempted']);assert.deepEqual(s.bank.clicks,[]);
 assert.equal(out.paused,true);assert.deepEqual(r.paused,[['Amex US','challenge']]);
 // A sign-in form counts as a challenge too.
 s=syntheticBank({rows:available('Shop A'),mutate:b=>{b.children.push(el('input',{attrs:{type:'password'}}));}});
 out=await runAddOffers(request('Shop A'),io(s.page).io);assert.equal(out.stopped,'challenge');assert.deepEqual(s.bank.clicks,[]);
 // A challenge right after the first click: that add is not confirmed as added; the rest are not attempted.
 s=syntheticBank({rows:available('Shop A','Shop B'),lag:5,onClick:b=>{b.challenge=true;}});
 r=io(s.page);out=await runAddOffers(request('Shop A','Shop B'),r.io);
 assert.deepEqual(out.results.map(x=>x.result),['challenge','not_attempted']);assert.deepEqual(s.bank.clicks,['Shop A']);assert.deepEqual(r.paused,[['Amex US','challenge']]);
 // The bank tab navigates away after a click.
 s=syntheticBank({rows:available('Shop A','Shop B'),lag:1,onClick:b=>{b.href='https://bank.test/elsewhere';}});
 r=io(s.page);out=await runAddOffers(request('Shop A','Shop B'),r.io);
 assert.deepEqual(out.results.map(x=>x.result),['navigated','not_attempted']);assert.deepEqual(r.paused,[['Amex US','navigated']]);
 // The page script throws (tab closed, script blocked).
 r=io({run:async()=>{throw Error('No tab with id');}});out=await runAddOffers(request('Shop A','Shop B'),r.io);
 assert.deepEqual(out.results.map(x=>x.result),['error','not_attempted']);assert.deepEqual(r.paused,[['Amex US','error']]);
 // A malformed answer from the page is an error, not a success.
 r=io({run:async()=>({state:'clicked'})});out=await runAddOffers(request('Shop A'),r.io);assert.equal(out.stopped,'error');
});

test('pace: at least the set gap between two clicks on a bank, with a random part, and the per-session cap',async()=>{
 const names=Array.from({length:ADD_OFFER_PACE.sessionCap+3},(_,i)=>'Shop '+String.fromCharCode(65+(i%26))+(i>=26?i:''));
 const {bank,page}=syntheticBank({rows:available(...names)});
 const clickTimes=[];const c=clock();
 const run=page.run;page.run=async a=>{if(a.mode==='click')clickTimes.push(c.now());return run(a);};
 let draws=0;const randoms=[0,0.999,0.25];
 const out=await runAddOffers({...request(),offers:names.map(n=>offer(n))},io(page,{clock:c,now:c.now,sleep:c.sleep,random:()=>randoms[draws++%3]}).io);
 assert.equal(bank.clicks.length,ADD_OFFER_PACE.sessionCap,'never more than the cap in one session');
 assert.deepEqual(out.results.slice(-3).map(r=>r.result),['session_cap','not_attempted','not_attempted']);
 const gaps=clickTimes.slice(1).map((t,i)=>t-clickTimes[i]);
 assert.ok(gaps.every(g=>g>=ADD_OFFER_PACE.minGapMs),'every gap is at least the minimum: '+Math.min(...gaps));
 assert.ok(gaps.every(g=>g<ADD_OFFER_PACE.minGapMs+ADD_OFFER_PACE.jitterMs+ADD_OFFER_VERIFY.tries*ADD_OFFER_VERIFY.waitMs));
 assert.ok(new Set(gaps).size>1,'the gap is randomized');
 // The cap counts from the action log, so a new batch (or a restarted service worker) in the same hour is still capped...
 const s2=syntheticBank({rows:available('Shop Late')});
 const prior=createActionLog(memory());
 for(let i=0;i<ADD_OFFER_PACE.sessionCap;i++)await prior.append({bank:'Amex US',cardId:'amex-card-a',merchant:'Old '+i,at:new Date(c.now()-1000*i).toISOString(),result:'added',clicked:true});
 let o=await runAddOffers(request('Shop Late'),io(s2.page,{clock:c,now:c.now,sleep:c.sleep,log:prior}).io);
 assert.deepEqual(o.results.map(r=>r.result),['session_cap']);assert.deepEqual(s2.bank.clicks,[]);
 // ...another bank is not...
 const other=createActionLog(memory());for(const e of await prior.get())await other.append({...e,bank:'Chase'});
 o=await runAddOffers(request('Shop Late'),io(s2.page,{clock:c,now:c.now,sleep:c.sleep,log:other}).io);assert.deepEqual(o.results.map(r=>r.result),['added']);
 // ...and after the window the cap lifts, with the gap still kept from the last logged click.
 c.tick(ADD_OFFER_PACE.sessionMs);
 const s3=syntheticBank({rows:available('Shop Next')});
 o=await runAddOffers(request('Shop Next'),io(s3.page,{clock:c,now:c.now,sleep:c.sleep,log:prior}).io);assert.deepEqual(o.results.map(r=>r.result),['added']);
 // A new batch right after a click waits out the gap first.
 const c4=clock();const l4=createActionLog(memory());
 await l4.append({bank:'Amex US',cardId:'amex-card-a',merchant:'Just now',at:new Date(c4.now()-1000).toISOString(),result:'added',clicked:true});
 const s4=syntheticBank({rows:available('Shop Q')});
 await runAddOffers(request('Shop Q'),io(s4.page,{clock:c4,now:c4.now,sleep:c4.sleep,log:l4,random:()=>0}).io);
 assert.equal(c4.waits[0],ADD_OFFER_PACE.minGapMs-1000);
});

test('the kill switch: no click while add_offer is off, and turning it off mid-batch stops the next add',async()=>{
 let s=syntheticBank({rows:available('Shop A')});
 let out=await runAddOffers(request('Shop A'),io(s.page,{writeAllowed:()=>false}).io);
 assert.deepEqual(out.results.map(r=>r.result),['disabled']);assert.deepEqual(s.bank.clicks,[]);assert.equal(out.paused,false);
 s=syntheticBank({rows:available('Shop A','Shop B','Shop C')});
 let on=true;const c=clock();const r=io(s.page,{clock:c,now:c.now,writeAllowed:(bank,verb)=>{assert.equal(verb,'add_offer');return on;},
  sleep:async ms=>{await c.sleep(ms);if(ms>=ADD_OFFER_PACE.minGapMs)on=false;}});
 out=await runAddOffers(request('Shop A','Shop B','Shop C'),r.io);
 assert.deepEqual(out.results.map(x=>x.result),['added','disabled','not_attempted']);assert.deepEqual(s.bank.clicks,['Shop A']);
});

test('only a well-formed request for one card of a bank with an add path is accepted',()=>{
 const good=request('Shop A');assert.deepEqual(validateAddOffer(good),good);
 const bad=[
  {...good,type:'remove_offer'},{...good,bank:'Citi US'},{...good,bank:'Amex HK'},{...good,cardId:''},{...good,offers:[]},
  {...good,extra:1},{...good,offers:[{...offer('Shop A'),selector:'#x'}]},{...good,offers:[offer('Shop A'),offer('Shop A')]},
  {...good,offers:[offer('<b>Shop</b>')]},{...good,offers:[offer('Shop 4111 1111 1111')]},{...good,offers:Array.from({length:61},(_,i)=>offer('S'+i))},
  {...good,cardId:'4111111111111111'},null,'add_offer',
 ];
 for(const m of bad)assert.throws(()=>validateAddOffer(m),/invalid_add_offer/,JSON.stringify(m));
});

test('the action log keeps only its fields, stays bounded and lives under one local key',async()=>{
 const storage=memory();const log=createActionLog(storage);
 await log.append({bank:'Chase',cardId:'chase-card-a',merchant:'Shop A',at:'2030-06-01T12:00:00.000Z',result:'added',clicked:true,valueText:'x',html:'<p>'});
 assert.deepEqual((await log.get())[0],{bank:'Chase',cardId:'chase-card-a',merchant:'Shop A',at:'2030-06-01T12:00:00.000Z',result:'added',clicked:true});
 for(let i=0;i<ACTION_LOG_MAX+5;i++)await log.append({bank:'Chase',cardId:'c',merchant:'S'+i,at:'2030-06-01T12:00:00.000Z',result:'added'});
 assert.equal(storage.data[ACTION_LOG_KEY].length,ACTION_LOG_MAX);assert.equal(storage.data[ACTION_LOG_KEY].at(-1).merchant,'S'+(ACTION_LOG_MAX+4));
});

// ---- the recipe side: write verbs are package code; a recipe may switch add_offer off, never add a verb ----
const subtle=globalThis.crypto.subtle;
const keyPair=async()=>{const p=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const {kty,crv,x,y}=await subtle.exportKey('jwk',p.publicKey);return {pub:{kty,crv,x,y},priv:await subtle.exportKey('jwk',p.privateKey)};};
const sign=async(payload,priv)=>{const text=JSON.stringify(payload);
 const key=await subtle.importKey('jwk',priv,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const sig=new Uint8Array(await subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(text)));
 return {schema:1,payload:text,signature:Buffer.from(sig).toString('base64url')};};
// A package whose recipe switches add_offer on for Amex US (the shipped one switches it on for no bank yet).
const writing=()=>({...structuredClone(PACKAGED_RECIPES),writes:{'Amex US':['add_offer']}});

test('write verbs: one, add_offer; the shipped recipe switches it on for no bank',()=>{
 assert.deepEqual(WRITE_VERBS,['add_offer']);
 assert.ok(!STEP_TYPES.some(t=>/add|click|enrol|write/i.test(t)),'no read step type can write');
 for(const bank of Object.keys(PACKAGED_RECIPES.recipes))assert.equal(writeAllowed(PACKAGED_RECIPES,bank,'add_offer'),false,bank);
 assert.deepEqual(payloadProblems(writing(),allowList(writing())),[]);
 assert.equal(writeAllowed(writing(),'Amex US','add_offer'),true);
 assert.equal(writeAllowed({...writing(),paused:['Amex US']},'Amex US','add_offer'),false,'a paused bank adds nothing');
 assert.equal(writeAllowed(writing(),'Amex US','remove_offer'),false);
});

test('a recipe that adds a write verb, or switches one on beyond the package, is rejected',()=>{
 const allow=allowList(writing());
 const v=p=>({...structuredClone(writing()),version:2,...p});
 const cases={
  'new verb':[v({writes:{'Amex US':['add_offer','remove_offer']}}),'verb_not_allowed'],
  'other verb only':[v({writes:{'Amex US':['enroll']}}),'verb_not_allowed'],
  'switches on a bank the package does not':[v({writes:{'Amex US':['add_offer'],Chase:['add_offer']}}),'verb_not_allowed'],
  'unknown bank':[v({writes:{'Wells Fargo':['add_offer']}}),'unknown_bank'],
  'not a list':[v({writes:{'Amex US':'add_offer'}}),'schema'],
  'repeated verb':[v({writes:{'Amex US':['add_offer','add_offer']}}),'schema'],
  'writes not an object':[v({writes:['add_offer']}),'schema'],
 };
 for(const [name,[payload,reason]] of Object.entries(cases))assert.ok(payloadProblems(payload,allow).includes(reason),name+': '+payloadProblems(payload,allow));
 // A click as a read step is still a step type the schema does not know.
 const step=v({});step.recipes.Chase.steps=[{type:'add_offer',selector:'#add'}];
 assert.ok(payloadProblems(step,allow).includes('step_not_allowed'));
 // Switching off is always allowed.
 assert.deepEqual(payloadProblems(v({writes:{}}),allow),[]);assert.deepEqual(payloadProblems(v({writes:{'Amex US':[]}}),allow),[]);
});

test('a signed recipe turns add_offer off with no new package; a tampered one cannot turn on a new verb',async()=>{
 const {pub,priv}=await keyPair();
 const packaged=writing();
 let doc=null;const fetch=async()=>new Response(JSON.stringify(doc),{status:200});
 let t=1_000_000;
 const r=createRecipes({storage:memory(),url:'https://gateway.test'+RECIPES_PATH,now:()=>t,providers:structuredClone(PROVIDERS),packaged,publicKey:pub,fetch});
 await r.ready;
 assert.equal(r.writeAllowed('Amex US','add_offer'),true);assert.equal(r.writeAllowed('Chase','add_offer'),false);
 // A tampered document that adds a verb is rejected as a whole; adds stay as they were.
 doc=await sign({...structuredClone(packaged),version:2,writes:{'Amex US':['add_offer','remove_offer']}},priv);
 assert.deepEqual(await r.refresh({force:true}),{ok:false,reason:'schema'});
 assert.equal(r.writeAllowed('Amex US','remove_offer'),false);
 // A document altered after signing fails the signature.
 const signed=await sign({...structuredClone(packaged),version:2,writes:{}},priv);
 doc={...signed,payload:signed.payload.replace('"writes":{}','"writes":{"Chase":["add_offer"]}')};
 assert.deepEqual(await r.refresh({force:true}),{ok:false,reason:'signature'});
 // The kill switch: the next daily check picks up a document without Amex US under `writes`.
 doc=await sign({...structuredClone(packaged),version:3,writes:{}},priv);
 t+=24*60*60*1000;
 assert.deepEqual(await r.refresh(),{ok:true,version:3});
 assert.equal(r.writeAllowed('Amex US','add_offer'),false);
 // The runner asks the switch before the click: nothing is clicked.
 const s=syntheticBank({rows:available('Shop A')});
 const out=await runAddOffers(request('Shop A'),io(s.page,{writeAllowed:r.writeAllowed}).io);
 assert.deepEqual(out.results.map(x=>x.result),['disabled']);assert.deepEqual(s.bank.clicks,[]);
 // Pausing the bank also stops adds.
 doc=await sign({...structuredClone(packaged),version:4,paused:['Amex US']},priv);
 assert.deepEqual(await r.refresh({force:true}),{ok:true,version:4});assert.equal(r.writeAllowed('Amex US','add_offer'),false);
});
