// Amex US add_offer adapter (#1231, epic #1226), on synthetic fixtures only: no bank page is read, nobody signs in.
// The fixtures are DOM trees (tests/fixtures/add-offer/amex-us-add-offer-{before,after}.json) run through the real
// addOfferInPage and runAddOffers; the tiny DOM below understands the selector forms the adapter uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {addOfferInPage,createActionLog,runAddOffers} from '../extension-next/offer-add.js';
import {addOfferAdapter,ADD_OFFER_ADAPTERS} from '../extension-next/offer-add-adapters.js';

const load=n=>JSON.parse(fs.readFileSync(new URL('./fixtures/add-offer/'+n,import.meta.url),'utf8'));
const BEFORE=load('amex-us-add-offer-before.json'),AFTER=load('amex-us-add-offer-after.json');
const CARD=BEFORE.card;
const ADAPTER=addOfferAdapter('Amex US',CARD);

// ---- tiny DOM: tag, [attr], [attr=v], [attr^=v], comma lists, descendant search ----
function build(n,hooks){
 const attrs=n.attrs||{};
 const e={tagName:n.tag.toUpperCase(),attrs:{...attrs},ownText:n.text||'',hidden:!!n.hidden,disabled:!!attrs.disabled,node:n,
  children:(n.children||[]).map(c=>build(c,hooks)),
  getAttribute:k=>k in e.attrs?String(e.attrs[k]):null,getClientRects:()=>e.hidden?[]:[{}],
  click(){hooks.onClick?.(e);},
  querySelectorAll:q=>desc(e).filter(d=>matches(d,q))};
 Object.defineProperty(e,'innerText',{get:()=>[e.ownText,...e.children.map(c=>c.innerText)].filter(Boolean).join(' ')});
 return e;
}
const desc=e=>e.children.flatMap(c=>[c,...desc(c)]);
const compound=(e,c)=>{
 const m=c.trim().match(/^([a-z]*)((?:\[[\w-]+(?:\^?=)"?[^"\]]*"?\])*)$/i);
 if(!m)throw new SyntaxError(c);
 if(m[1]&&e.tagName!==m[1].toUpperCase())return false;
 return [...m[2].matchAll(/\[([\w-]+)(\^?=)"?([^"\]]*)"?\]/g)].every(([,k,op,v])=>{const a=e.getAttribute(k);return a!==null&&(op==='='?a===v:a.startsWith(v));});
};
const matches=(e,q)=>q.split(',').some(c=>compound(e,c));

// A fake bank page over a fixture. A click on an Add button swaps that row to the added shape (after `lag` more reads).
function site(fixture,{mutate=()=>{},lag=0,noEffect=false}={}){
 const st={fixture:structuredClone(fixture),clicks:[],reads:0,pending:new Map()};
 const rowsOf=t=>t.dom.children[1].children;
 const run=async args=>{
  st.reads++;
  for(const [m,at] of [...st.pending])if(st.reads>=at){
   st.pending.delete(m);
   const r=rowsOf(st.fixture).find(r=>r.children[2].text===m);
   r.children[3]={tag:'span',attrs:{'aria-label':'Added to Card'},text:'Added to Card'};
  }
  const tree=structuredClone(st.fixture);mutate(tree,st);
  globalThis.document=build(tree.dom,{onClick:b=>{const m=b.getAttribute('aria-label').replace('Add to card offer: ','');st.clicks.push(m);if(!noEffect)st.pending.set(m,st.reads+lag+1);}});
  globalThis.location={href:tree.href};
  try{return addOfferInPage(args);}finally{delete globalThis.document;delete globalThis.location;}
 };
 return {st,page:{run}};
}
const memory=()=>{const data={};return {get:async k=>({[k]:data[k]}),set:async o=>{Object.assign(data,o);}};};
const request=(...ms)=>({type:'add_offer',bank:'Amex US',cardId:CARD.id,offers:ms.map(m=>({merchant:m,valueText:VALUES[m]}))});
const VALUES={'Test Merchant One':'Spend $25 or more, get a $5 statement credit','Test Merchant Two':'Spend $50 or more, get a $10 statement credit','Test Merchant Three':'Get 5% back on purchases, up to $20'};
function ioFor(page,extra={}){
 let t=Date.parse('2030-06-01T12:00:00Z');const paused=[];
 return {paused,io:{page,sel:ADAPTER.sel,addPrefix:ADAPTER.addPrefix,cardLabel:ADAPTER.cardLabel,writeAllowed:()=>true,pause:(b,r)=>paused.push([b,r]),log:createActionLog(memory()),now:()=>t,sleep:async ms=>{t+=ms;},random:()=>0.5,...extra}};
}

test('the adapter is registered for Amex US only and builds its label from the card tail',()=>{
 assert.deepEqual(Object.keys(ADD_OFFER_ADAPTERS),['Amex US']);
 assert.equal(ADAPTER.cardLabel,'-12345');
 assert.equal(addOfferAdapter('Amex US',{id:'x'}),null,'no tail, no adapter');
 assert.equal(addOfferAdapter('Amex US',{id:'x',tail:'12'}),null);
 assert.equal(addOfferAdapter('Amex US',{id:'x',tail:'12345; drop'}),null);
 assert.equal(addOfferAdapter('Chase',CARD),null,'Chase is #1232');
});

test('fixtures: every chosen offer is added and confirmed, the unchosen one is never clicked',async()=>{
 const {st,page}=site(BEFORE,{lag:1});
 const {io}=ioFor(page);
 const out=await runAddOffers(request('Test Merchant One','Test Merchant Three'),io);
 assert.deepEqual(out.results.map(r=>r.result),['added','added']);
 assert.deepEqual(st.clicks,['Test Merchant One','Test Merchant Three']);
 assert.equal(out.stopped,null);
});

test('fixtures: the page after an add reads as added and is not clicked again',async()=>{
 const {st,page}=site(AFTER);
 const out=await runAddOffers(request('Test Merchant One','Test Merchant Two'),ioFor(page).io);
 assert.deepEqual(out.results.map(r=>r.result),['already_added','added']);
 assert.deepEqual(st.clicks,['Test Merchant Two']);
});

test('fixtures: a click with no effect is not_confirmed, never added',async()=>{
 const {page}=site(BEFORE,{noEffect:true});
 const out=await runAddOffers(request('Test Merchant One','Test Merchant Two'),ioFor(page).io);
 assert.deepEqual(out.results.map(r=>r.result),['not_confirmed','not_attempted']);
});

const rowOf=(t,m)=>t.dom.children[1].children.find(r=>r.children[2].text===m);
const MUTATIONS={
 'add button renamed':[t=>{rowOf(t,'Test Merchant One').children[3].attrs['aria-label']='Enroll';},'structure_changed'],
 'add button now names another merchant':[t=>{rowOf(t,'Test Merchant One').children[3].attrs['aria-label']='Add to card offer: Test Merchant Two';},'structure_changed'],
 'second button in the row':[t=>{rowOf(t,'Test Merchant One').children.push({tag:'button',attrs:{'aria-label':'Add to card offer: Test Merchant One'},text:'Add'});},'structure_changed'],
 'button moved out of the row':[t=>{const r=rowOf(t,'Test Merchant One');t.dom.children[1].children.push({tag:'div',children:[r.children.pop()]});},'structure_changed'],
 'add control is a link':[t=>{const b=rowOf(t,'Test Merchant One').children[3];b.tag='a';},'structure_changed'],
 'add button disabled':[t=>{rowOf(t,'Test Merchant One').children[3].attrs['aria-disabled']='true';},'structure_changed'],
 'card label shows another tail':[t=>{t.dom.children[0].text='-99999';},'wrong_card'],
 'two card labels':[t=>{t.dom.children.push({tag:'button',attrs:{'aria-label':'open_title'},text:'-12345'});},'wrong_card'],
 'card label gone':[t=>{t.dom.children[0].hidden=true;},'structure_changed'],
 'offer region renamed':[t=>{for(const r of t.dom.children[1].children)r.attrs['aria-label']='deal';},'not_listed'],
 'password prompt':[t=>{t.dom.children.push({tag:'input',attrs:{type:'password'}});},'challenge'],
};
test('mutation fixtures: no click, and a changed page gives the stopping result (structure_changed for a moved anchor)',async()=>{
 for(const [name,[mutate,expect]] of Object.entries(MUTATIONS)){
  const {st,page}=site(BEFORE,{mutate});
  const {io}=ioFor(page);
  const out=await runAddOffers(request('Test Merchant One','Test Merchant Two'),io);
  assert.deepEqual(st.clicks,[],name+': nothing clicked');
  assert.equal(out.results[0].result,expect,name);
 }
});
