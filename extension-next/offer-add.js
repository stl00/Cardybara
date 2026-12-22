// The connector's one write verb, add_offer (#1230; owner approved 2026-12-18 for user-started adds only, epic #1226).
// Everything else the connector does stays read-only. Pure module: no chrome.* and no network. The caller supplies the
// bank tab (`page.run`, which runs addOfferInPage there), the recipe switch, a clock, a sleep and storage, so the same
// code runs in the service worker and in tests against synthetic pages.
//
// Guards, in order, for every offer of a batch:
// - the request names one bank, one card and the offers the user chose (merchant and value text as read); nothing else;
// - the recipe in use switches add_offer on for the bank (kill switch, recipe-core.js `writes`) and the bank is not paused;
// - person pace: at least ADD_OFFER_PACE.minGapMs plus a random part between two clicks on one bank, and at most
//   ADD_OFFER_PACE.sessionCap clicks per bank in any ADD_OFFER_PACE.sessionMs, counted from the action log so a
//   restarted service worker keeps the count;
// - before the click the page shows the expected card, exactly one row for the offer, still available, with exactly
//   one Add control inside that row whose name names the merchant (two anchors); otherwise no click;
// - one click; then a re-read. "added" is reported only when the re-read shows the row as added;
// - a challenge, an error or a page that moved stops the batch and pauses the bank's adds; a changed structure, the
//   wrong card or an unconfirmed add stops the batch without a guess.
// Every attempt goes to a local action log (merchant, card id, time, result) that never leaves the device here.

export const ADD_OFFER_VERB='add_offer';
// The banks with an add_offer path at all (#1231 Amex US, #1232 Chase). The recipe still has to switch each one on.
export const ADD_OFFER_BANKS=['Amex US','Chase'];
export const ADD_OFFER_PACE=Object.freeze({minGapMs:8000,jitterMs:8000,sessionCap:30,sessionMs:60*60*1000});
// How often and how long to re-read after a click before an add counts as not confirmed.
export const ADD_OFFER_VERIFY=Object.freeze({tries:4,waitMs:1500});
export const ACTION_LOG_KEY='cardybara:actionLog';
export const ACTION_LOG_MAX=500;
const MAX_OFFERS=60;
// Results that stop the batch, and those of them that also pause the bank's adds until the user starts them again.
const STOPS=['disabled','session_cap','challenge','error','navigated','structure_changed','wrong_card','not_confirmed'];
const PAUSES=['challenge','error','navigated'];
export const ADD_OFFER_RESULTS=['added','already_added','not_listed','ambiguous','not_attempted',...STOPS];

const plain=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
const onlyKeys=(o,keys)=>plain(o)&&Object.keys(o).every(k=>keys.includes(k));
// The same limits as a read offer row (protocol.js): short visible text, no markup, no card-number-like digit runs.
const line=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[<>\u0000-\u001f]/.test(v)&&!/(?:\d[ -]?){9,}/.test(v);

/**
 * Checks an add request from the PWA: {type:'add_offer', bank, cardId, offers:[{merchant, valueText}]}, one card per
 * request, the offers as the connector read them. Throws `invalid_add_offer` on anything else. Returns a clean copy.
 */
export function validateAddOffer(m){
 const bad=()=>{throw Error('invalid_add_offer');};
 if(!onlyKeys(m,['type','bank','cardId','offers'])||m.type!==ADD_OFFER_VERB)bad();
 if(!ADD_OFFER_BANKS.includes(m.bank)||!line(m.cardId,80))bad();
 if(!Array.isArray(m.offers)||m.offers.length<1||m.offers.length>MAX_OFFERS)bad();
 const seen=new Set();
 const offers=m.offers.map(o=>{
  if(!onlyKeys(o,['merchant','valueText'])||!line(o.merchant,80)||!line(o.valueText,60))bad();
  const key=o.merchant+'\n'+o.valueText;if(seen.has(key))bad();seen.add(key);
  return {merchant:o.merchant,valueText:o.valueText};
 });
 return {type:ADD_OFFER_VERB,bank:m.bank,cardId:m.cardId,offers};
}

/**
 * Runs in the bank tab (chrome.scripting.executeScript), so it is self-contained: it uses only its argument and the
 * page. args: {mode:'check'|'click', cardLabel, merchant, valueText, sel:{card,row,merchant,value,add,added,challenge},
 * addPrefix}. The selectors come from the bank's signed recipe data. Returns {state, href} where state is one of
 * challenge, structure_changed, wrong_card, not_listed, ambiguous, added, available, clicked.
 */
export function addOfferInPage(args){
 const href=String(location.href);
 const out=state=>({state,href});
 const s=args&&args.sel;
 if(!s||typeof s.card!=='string'||typeof s.row!=='string'||typeof s.merchant!=='string'||typeof s.value!=='string'||typeof s.add!=='string'||typeof s.added!=='string')return out('structure_changed');
 const all=(root,q)=>{try{return [...root.querySelectorAll(q)];}catch{return null;}};
 const shown=e=>!!e&&e.getClientRects().length>0&&!e.hidden&&e.getAttribute('aria-hidden')!=='true';
 const text=e=>String(e.innerText||e.textContent||'').replace(/\s+/g,' ').trim();
 const name=e=>String(e.getAttribute('aria-label')||text(e)).replace(/\s+/g,' ').trim();
 if((all(document,'input[type=password]')||[]).some(shown)||(s.challenge&&(all(document,s.challenge)||[]).some(shown)))return out('challenge');
 // Anchor 0: the page shows the card the user chose, and only that one.
 const cards=all(document,s.card);if(!cards)return out('structure_changed');
 const visibleCards=cards.filter(shown);
 if(!visibleCards.length)return out('structure_changed');
 if(visibleCards.length!==1||text(visibleCards[0])!==args.cardLabel)return out('wrong_card');
 // Anchor 1: exactly one visible row whose merchant and value read as the offer the user chose.
 const rows=all(document,s.row);if(!rows)return out('structure_changed');
 const matches=rows.filter(r=>shown(r)&&(all(r,s.merchant)||[]).filter(shown).map(text).includes(args.merchant)&&(all(r,s.value)||[]).filter(shown).map(text).includes(args.valueText));
 if(!matches.length)return out('not_listed');
 if(matches.length>1)return out('ambiguous');
 const row=matches[0];
 if((all(row,s.added)||[]).some(shown))return out('added');
 // Anchor 2: exactly one visible, enabled button inside that row, named for this merchant. A decoy, a renamed button
 // or a button that moved out of the row ends here without a click.
 const adds=(all(row,s.add)||[]).filter(shown);
 if(adds.length!==1)return out('structure_changed');
 const add=adds[0];
 if(String(add.tagName).toUpperCase()!=='BUTTON'||add.disabled||add.getAttribute('aria-disabled')==='true')return out('structure_changed');
 if(name(add)!==String(args.addPrefix||'')+args.merchant)return out('structure_changed');
 if(args.mode!=='click')return out('available');
 add.click();
 return out('clicked');
}

/** The local action log: {get(), append(entry)} over chrome.storage.local-like storage. Newest last, ACTION_LOG_MAX kept. */
export function createActionLog(storage){
 const get=async()=>{try{const v=(await storage.get(ACTION_LOG_KEY))?.[ACTION_LOG_KEY];return Array.isArray(v)?v:[];}catch{return [];}};
 const append=async entry=>{
  const clean={bank:entry.bank,cardId:entry.cardId,merchant:entry.merchant,at:entry.at,result:entry.result,clicked:!!entry.clicked};
  const list=[...await get(),clean].slice(-ACTION_LOG_MAX);
  await storage.set({[ACTION_LOG_KEY]:list});
  return clean;
 };
 return {get,append};
}

// The page a batch started on: origin and path. A later step on another one is an unexpected navigation.
const placeOf=href=>{try{const u=new URL(href);return u.origin+u.pathname;}catch{return null;}};

/**
 * Adds the offers of one validated request, one at a time.
 * io: {page:{run(args)->{state,href}}, sel, addPrefix, cardLabel, writeAllowed(bank,verb), pause(bank,reason),
 *      (writeAllowed is the recipe switch and the bank's local pause together; it is asked before every click)
 *      log (createActionLog), now(), sleep(ms), random(), pace, verify}.
 * Returns {bank, cardId, stopped: result|null, paused: boolean, results:[{merchant, valueText, result}]}.
 */
export async function runAddOffers(request,io){
 const req=validateAddOffer(request);
 const pace={...ADD_OFFER_PACE,...io.pace},verify={...ADD_OFFER_VERIFY,...io.verify};
 const now=io.now||Date.now,random=io.random||Math.random,sleep=io.sleep||(ms=>new Promise(r=>setTimeout(r,ms)));
 const results=[];let stopped=null,place=null;
 const record=async(offer,result,clicked=false)=>{
  results.push({merchant:offer.merchant,valueText:offer.valueText,result});
  await io.log.append({bank:req.bank,cardId:req.cardId,merchant:offer.merchant,at:new Date(now()).toISOString(),result,clicked});
 };
 // One read of the bank tab, held to the page the batch started on.
 const look=async(offer,mode)=>{
  let r;
  try{r=await io.page.run({mode,cardLabel:io.cardLabel,merchant:offer.merchant,valueText:offer.valueText,sel:io.sel,addPrefix:io.addPrefix});}catch{return 'error';}
  if(!r||typeof r.state!=='string')return 'error';
  const here=placeOf(r.href);
  if(!here)return 'error';
  if(place===null)place=here;else if(here!==place)return 'navigated';
  return r.state;
 };
 const clicksSince=async t=>(await io.log.get()).filter(e=>e.bank===req.bank&&e.clicked&&Date.parse(e.at)>t);
 for(const offer of req.offers){
  if(stopped){await record(offer,'not_attempted');continue;}
  if(!io.writeAllowed(req.bank,ADD_OFFER_VERB)){stopped='disabled';await record(offer,'disabled');continue;}
  const recent=await clicksSince(now()-pace.sessionMs);
  if(recent.length>=pace.sessionCap){stopped='session_cap';await record(offer,'session_cap');continue;}
  const before=await look(offer,'check');
  if(before==='added'){await record(offer,'already_added');continue;}
  if(before==='not_listed'||before==='ambiguous'){await record(offer,before);continue;}
  if(before!=='available'){stopped=STOPS.includes(before)?before:'error';await record(offer,stopped);continue;}
  // Person pace: wait out the gap since the last click on this bank, plus a random part, then look again.
  const last=recent.reduce((m,e)=>Math.max(m,Date.parse(e.at)),-Infinity);
  const gap=pace.minGapMs+Math.floor(random()*pace.jitterMs);
  const wait=Number.isFinite(last)?Math.max(0,last+gap-now()):0;
  if(wait>0){
   await sleep(wait);
   // The switch may have been turned off while waiting.
   if(!io.writeAllowed(req.bank,ADD_OFFER_VERB)){stopped='disabled';await record(offer,'disabled');continue;}
  }
  const clicked=await look(offer,'click');
  if(clicked!=='clicked'){
   if(clicked==='added'){await record(offer,'already_added');continue;}
   if(clicked==='not_listed'||clicked==='ambiguous'){await record(offer,clicked);continue;}
   stopped=STOPS.includes(clicked)?clicked:'error';await record(offer,stopped);continue;
  }
  // Re-read: only a row that now reads as added is reported as added.
  let after='not_confirmed';
  for(let i=0;i<verify.tries;i++){
   await sleep(verify.waitMs);
   const seen=await look(offer,'check');
   if(seen==='added'){after='added';break;}
   if(PAUSES.includes(seen)||seen==='wrong_card'){after=seen;break;}
  }
  if(after!=='added')stopped=after;
  await record(offer,after,true);
 }
 const paused=PAUSES.includes(stopped);
 if(paused)await io.pause?.(req.bank,stopped);
 return {bank:req.bank,cardId:req.cardId,stopped,paused,results};
}
