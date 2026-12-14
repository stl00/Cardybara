// Moving a wallet kept in the extension into the PWA (#1118). The extension's wallet page offers its wallet document
// (#411 format, in the shape sync uploads: no page content) to its own worker; the PWA asks the worker for it over the
// connector bridge (#1114), imports it with the backup's merge rules (writeWalletDocument) and confirms only when every
// card came across. The extension never deletes its copy: the old storage stays as it was, confirmed or not.
//
// The next tagged connector package has a fixed extension id (release.json connectorKey, docs/RELEASE.md). Replacing an
// older unpacked install with it gives a new, empty extension storage, so the hand-over must start from the old install,
// before it is replaced. That is why the wallet page names its own extension id in the PWA address it opens: the PWA
// then asks that install, not the id it was built with.
import {readWalletDocument,writeWalletDocument,isNewerWalletDocument} from './walletDocument.js';

export const HANDOVER_ROUTE='wallet-handover';
const ID=/^[a-p]{32}$/;
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);

/** The PWA address the wallet page opens: the PWA's origin and the asking install's own extension id. */
export const handoverUrl=(origin,id)=>ID.test(id||'')?`${origin}/#${HANDOVER_ROUTE}=${id}`:null;
/** The extension id a hand-over address names, or null. Any other hash is not a hand-over. */
export function handoverId(hash){
 const m=new RegExp(`^#${HANDOVER_ROUTE}=([a-p]{32})$`).exec(String(hash||''));
 return m?m[1]:null;
}

/** Every card id the document holds: cards added in the wallet and cards a bank snapshot showed. */
export function walletCardIds(doc){
 const ids=new Set();
 for(const c of [...(Array.isArray(doc?.walletCards?.cards)?doc.walletCards.cards:[]),...(Array.isArray(doc?.cards)?doc.cards:[])])if(typeof c?.id==='string')ids.add(c.id);
 return [...ids];
}

/**
 * The extension's wallet page: what it hands to its worker. The document is the one sync uploads (no page content),
 * so the bridge carries nothing a signed-in wallet would not upload anyway.
 */
export async function handoverOffer({storage,readBenefitEvents,readCostEvents,now=()=>new Date().toISOString()}){
 const document=await readWalletDocument({storage,readBenefitEvents,readCostEvents});
 return {schema:1,document,cards:walletCardIds(document).length,offeredAt:now()};
}

/**
 * What the wallet page shows about the hand-over: `none` for an empty wallet (nothing to move), `moved` once the PWA
 * confirmed this many cards (or more), else `pending`: the notice stays until the PWA confirms.
 */
export function handoverNotice({cards,stored}){
 if(!(cards>0))return {state:'none'};
 if(plain(stored)&&typeof stored.confirmedAt==='string'&&stored.confirmedCards>=cards)return {state:'moved',cards:stored.confirmedCards,at:stored.confirmedAt};
 return {state:'pending',cards,offered:!!plain(stored)&&typeof stored.offeredAt==='string'};
}

/** The worker's answer to the PWA's `wallet-handover` request, validated as it arrives at the PWA: null without one. */
export function receivedHandover(m){
 const h=m?.handover;
 if(!plain(h)||h.schema!==1||!plain(h.document)||!Number.isInteger(h.cards)||h.cards<0)return null;
 return {document:h.document,cards:h.cards};
}

/**
 * The PWA: imports a received hand-over into this device's stores with the backup's merge rules. Resolves with the
 * card count the PWA now holds from the document and the ids that did not arrive (none means the import is complete).
 * A newer document than this build knows throws `wallet_format_newer` and writes nothing, as an import would.
 */
export async function importHandover(handover,{storage,importBenefitEvents,importCostEvents,readBenefitEvents,readCostEvents,knownCard}){
 if(!handover)throw Error('no_handover');
 if(isNewerWalletDocument(handover.document)){const e=Error('wallet_format_newer');e.version=handover.document.formatVersion;throw e;}
 const want=walletCardIds(handover.document);
 await writeWalletDocument(handover.document,{storage,importBenefitEvents,importCostEvents,knownCard});
 const have=new Set(walletCardIds(await readWalletDocument({storage,readBenefitEvents,readCostEvents})));
 const missing=want.filter(id=>!have.has(id));
 return {cards:want.length-missing.length,missing};
}

/** One request to the connector and its answer, by request id; null when it does not answer in time. */
export function ask(connector,message,{uuid=()=>crypto.randomUUID(),timeoutMs=8000}={}){
 return new Promise(resolve=>{
  const requestId=uuid();let timer;
  const done=v=>{clearTimeout(timer);off();resolve(v);};
  const off=connector.on(m=>{if(m.requestId===requestId)done(m.ok===true?m:null);});
  timer=setTimeout(()=>done(null),timeoutMs);
  if(!connector.post({...message,requestId,channel:'cardybara-dashboard'}))done(null);
 });
}
