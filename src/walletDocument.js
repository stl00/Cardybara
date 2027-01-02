import {rematchCards,rematchRemovals} from './manualBanks.js';
import {WALLET_CARDS_KEY,WALLET_REMOVED_KEY,mergeWalletCards,liftRemoval} from './walletRegistry.js';
import {joinCards} from './cardMerge.js';
import {CARD_EDITS_KEY,readCardEdits,mergeCardEdits} from './cardEdits.js';
import {CARD_PRODUCT_KEY,readCardProductChoices,mergeCardProductChoices} from './cardProductChoice.js';
import {PAYMENT_MARKS_KEY,readPaymentMarks,mergePaymentMarks} from './paymentStates.js';
import {POINT_VALUES_KEY,readPointValueOverrides,storedPointValues,mergePointValues} from './pointValues.js';
import {REMINDER_SETTINGS_KEY,readSettings,normalizeSettings} from './reminders.js';
import {MERGE_DECLINED_KEY,MERGE_STATE_KEY,readDeclined,mergeDeclinedPairs} from './cardMergePairs.js';
import {validateCostBackup} from './costStore.js';
import {LIVE_KEY} from './live.js';
import {FORBIDDEN_KEYS} from '../gateway/src/walletSchema.js';
import {expandWalletWire,sortedLedgers} from './walletWire.js';
import {readBankReadings,storeBankReadings,mergeBankReadings,cleanReadings,emptyReadings} from './bankReadings.js';
import {REWARD_READINGS_KEY,readRewardReadings,storeRewardReadings,cleanRewardReadings,emptyRewardReadings} from './rewardReadings.js';
import {OFFER_READINGS_KEY,readOfferReadings,storeOfferReadings,cleanOfferReadings,emptyOfferReadings} from './offerReadings.js';
import {MANUAL_BALANCES_KEY,readManualBalances,storeManualBalances,cleanManualBalances,emptyManualBalances} from './manualBalances.js';
import {CHANGE_LOG_KEY,readChangeLog,storeChangeLog,emptyChangeLog} from './changeLog.js';
// plaidCards.js reaches this module back through plaidClient.js and walletSync.js, so nothing of it is read at load time.
import {readPlaidLinks,savePlaidLinks,mergePlaidLinks,plaidLinksSection,normalizePlaidLinks} from './plaidCards.js';

// The whole wallet as one versioned document: what a backup exports and an import restores.
// The bank snapshot rows (cards, rewards, transactions ...) stay at the top level, as older backups have them, so an
// older build can still read a file written here. Every other section is `{schema:1,...}` and is merged and
// validated by the module that owns it; nothing here copies their rules.
export const WALLET_FORMAT_VERSION=16;
export const FAVORITES_KEY='cardybara-favorites',IMPORT_KEY='cardybara-import';
/** Storage key (localStorage) or database (IndexedDB) -> the document section that carries it. */
export const DOCUMENT_STORAGE={
 [WALLET_CARDS_KEY]:'walletCards',[WALLET_REMOVED_KEY]:'walletCards',
 [MERGE_DECLINED_KEY]:'cardMerges',[CARD_EDITS_KEY]:'cardEdits',[CARD_PRODUCT_KEY]:'cardProducts',[PAYMENT_MARKS_KEY]:'paymentMarks',
 [POINT_VALUES_KEY]:'pointValues',[REMINDER_SETTINGS_KEY]:'reminderSettings',[FAVORITES_KEY]:'favorites',
 'cardybara-plaid-links-v1':'plaidLinks (Plaid card key and wallet card id only, plaidCards.js)',
 [IMPORT_KEY]:'snapshot rows (top level)',
 [LIVE_KEY]:'bankReadings (allow-listed readings and read times only, bankReadings.js)',
 [REWARD_READINGS_KEY]:'rewardReadings (point balances per card and programme, rewardReadings.js)',
 [OFFER_READINGS_KEY]:'offerReadings (card offers per bank and card, offerReadings.js)',
 [MANUAL_BALANCES_KEY]:'manualBalances (point balances the user typed in, manualBalances.js)',
 [CHANGE_LOG_KEY]:'changeLog (what a change set saved, who proposed it, and undos, changeLog.js)',
 'cardybara-personal':'personalBenefits (IndexedDB)','cardybara-account-ledger':'costLedger (IndexedDB)',
};
/**
 * Left out on purpose. Each is this device's own state, a cache, a secret or a pointer, and restoring it on another
 * device would be wrong or unsafe. The model key stores are not named here on purpose (only model-client.js may name them) and are never exported. A `cardybara-*` key that is in neither list fails tests/wallet-document.test.mjs.
 */
export const DEVICE_ONLY={
 'cardybara-language':'display language',
 'cardybara-wallet-check-v1':'the hand-set switch and last result of the wallet check (#1618); off unless written in this browser, so nothing synced or imported may set it',
 'cardybara-dev-connector-id':'a developer\'s connector id for a local preview, read on loopback pages only (#1114)',
 'cardybara-chat-resume':'which assistant chat was on screen, an unsent question and the time of the last activity (localStorage, chatResume.js): kept on this device only, cleared with the chat history; never synced (#1582)',
 'cardybara-chats':'the assistant\'s chat history (IndexedDB, chatStore.js): at most 50 conversations and 90 days, deleted with the assistant switch (#1224); never in the wallet document, synced with the account by chatSync.js (#1227)',
 'cardybara-chat-sync':'state of the chat sync (IndexedDB, chatSync.js): whose chats are here, the last number pulled and deletions to send; never uploaded (#1227)',
 'cardybara-voice-cloud-v1':'whether the user let this browser\'s speech service recognise voice input; each browser asks for itself',
 'cardybara-plaid-cards-v1':'cache of the Plaid-linked cards; the gateway holds them for the account and the wallet reads them again',
 'cardybara-plaid-dismissed-v1':'Plaid cards whose auto-added wallet card was removed on this device; other devices learn of the removal from the synced removal list',
 'cardybara-pet-v1':'pet state',
 'cardybara-plaid-offer-dismissed-v1':'whether this browser closed the Overview card that offers Plaid; each browser decides for itself',
 'cardybara.installCoachSeen':'whether this browser already showed the Home Screen install coach; each browser is its own',
 'cardybara-plaid-safari-v1':'a Plaid connection this Home Screen app sent to Safari and still waits for (known Plaid account and connection ids, one hour at most, cleared at sign-out, plaidSafari.js)',
 'cardybara-home-screen-banner-v1':'whether this Home Screen app already showed its sign-in banner; each browser is its own app',
 'cardybara-last-export-v1':'when this device last exported a backup file; the backup reminder reads it',
 'cardybara-backup-nudge-v1':'when this browser first saw a card and last dismissed the backup reminder; each browser decides for itself',
 'cardybara-auto-sync':'auto-sync switch of this browser',
 'cardybara-reminders-sent-v1':'which reminders this device already showed',
 'cardybara-fee-date-migration-v1':'marker that a one-time migration ran here',
 'cardybara-product-suggestions-v1':'model suggestion cache, asked again when needed',
 'cardybara-product-suggest-auto-v1':'suggestion switch of this browser',
 'cardybara-agent-bank':'assistant tab choice (session only)',
 'cardybara-agent-v1':'assistant conversation of this device',
 'cardybara-agent-session':'assistant session of this device',
 'cardybara-parser-settings':'parser settings of this device',
 'cardybara-assistant-hosted-notice':'whether this extension still owes its one notice that a deleted own model key was replaced by the hosted service (#1130)',
 'cardybara-state-v2':'collector state of this device',
 'cardybara.webGuideSeen':'first-launch guide seen',
 'cardybara-push-mirror':'reminder plan for this browser\'s service worker (IndexedDB)',
 'cardybara-web-push-v1':'push subscription state of this browser',
 'cardybara-sync-v1':'sync switch, server revision and last synced copy of this device (walletSync.js)',
 'cardybara-card-merge-state-v1':'undo records and sync-cycle counter of card merges (cardMergeFlow.js); an undo lasts one sync cycle on this device',
 'cardybara-sync-empty-v1':'whether this device\'s last pull found no cards in the account; the empty-wallet welcome says so (#1292)',
 'cardybara-sync-account-v1':'hash of the account this device last synced with, and the account the user kept apart from this wallet; never exported, so a backup cannot carry it to another device (#1179)',
 'cardybara-account-session-v1':'account session token of this device, never exported',
};
const SECTIONS=['walletCards','cardEdits','cardProducts','paymentMarks','pointValues','reminderSettings','favorites','personalBenefits','costLedger','bankReadings','cardMerges','plaidLinks','rewardReadings','manualBalances','offerReadings','changeLog'];
const MAX_FAVORITES=200,MAX_REMOVED=200,MAX_CARDS=40;

// formatVersion 0 is a backup from before the field existed: bank snapshot rows plus some of the sections.
// Add one function per version here (key = the version it upgrades from) and a test with an old fixture.
// 2 (#676): a registry card may belong to any US issuer (`genericBank:true`, or Capital One, Discover, U.S. Bank or Wells
// Fargo), which an older build rejects; version 1 documents carry over unchanged.
// 3 (#694): Barclays is a known bank, which an older build rejects without `genericBank`; cards, removals and snapshot
// rows stored under a Barclays institution name as a generic issuer move to it.
// 4 (#721): bank readings also hold the due date, autopay and no-payment status, which an older build would drop from
// the account when it merges; version 3 documents carry over unchanged.
// 5 (#803): manual Plaid card links (plaidLinks: Plaid card key and wallet card id) follow the wallet, which an older
// build would drop when it merges; version 4 documents carry over unchanged and get an empty section.
// 6 (#1001): point readings (rewardReadings) and the bank's statement date (in bankReadings) follow the wallet, which an
// older build would drop when it merges; version 5 documents carry over unchanged and get an empty section.
// 7 (#775): point balances typed in by the user (manualBalances) follow the wallet, which an older build would drop
// when it merges; version 6 documents carry over unchanged and get an empty section.
// 8 (#1145): sync may send benefit marks and handled-bill marks in the shorter form of walletWire.js, which an older
// build would read as empty sections and then overwrite the server copy with; it reads a version 8 copy without writing
// and asks for a reload instead. A version 8 document is expanded here, so the rest of the app only sees the full form;
// version 7 documents carry over unchanged. Benefit events and payment marks are kept in id and key order (sets).
// 9 (#1163): sync may also send the cost ledger, bank and point readings, typed balances and amounts used in the shorter
// form of walletWire.js, which a version 8 build would read as empty; version 8 documents are expanded and carry over
// unchanged. Cost events are kept in id order, like benefit events.
// 10 (#1188): HSBC US is a known bank, which an older build rejects without `genericBank`; cards, removals and snapshot
// rows stored under an HSBC US institution name as a generic issuer move to it, as Barclays did in version 3.
// 11 (#1121): card offers (offerReadings: per bank and card, merchant, value as printed, end date, added or available) follow
// the wallet, which an older build would drop when it merges; it reads a version 11 copy without writing and asks for a
// reload. Version 10 documents carry over unchanged and get an empty section.
// 12 (#1393): the change log (changeLog: what a change set saved, its source, and undos) follows the wallet, which an older
// build would drop when it merges, and a mark on a whole calendar month is sent as that month (walletWire.js), which an
// older build cannot read. Version 11 documents carry over unchanged and get an empty section.
// 13 (#1357): BOC HK, CNCBI, Hang Seng, Mox and Citi HK are known banks, whose cards an older build rejects; it reads a
// version 13 copy without writing and asks for a reload. Version 12 documents carry over unchanged.
// 14 (#1291): each bank's last read status (updated, partial, needs_login, needs_confirmation, failed) follows the wallet in
// bankReadings, where an older build would rewrite an unknown status as `updated` when it merges; it reads a version 14
// copy without writing and asks for a reload. Version 13 documents carry over unchanged.
// 15 (#1378): Amex UK (region UK, GBP) is a known bank, whose cards an older build rejects; it reads a version 15 copy
// without writing and asks for a reload. Version 14 documents carry over unchanged.
// 16 (#1406): TD (Canada, CAD) is a known bank, whose cards an older build rejects; it reads a version 16 copy without
// writing and asks for a reload. Version 15 documents carry over unchanged.
const rematchBanks=version=>doc=>({...doc,formatVersion:version,
 ...(Array.isArray(doc.cards)?{cards:rematchCards(doc.cards)}:{}),
 ...(plain(doc.walletCards)?{walletCards:{...doc.walletCards,cards:rematchCards(doc.walletCards.cards),removed:rematchRemovals(doc.walletCards.removed)}}:{}),
});
const MIGRATIONS={0:doc=>({...doc,formatVersion:1}),1:doc=>({...doc,formatVersion:2}),2:rematchBanks(3),3:doc=>({...doc,formatVersion:4}),4:doc=>({...doc,formatVersion:5}),5:doc=>({...doc,formatVersion:6}),6:doc=>({...doc,formatVersion:7}),7:doc=>({...doc,formatVersion:8}),8:doc=>({...doc,formatVersion:9}),9:rematchBanks(10),10:doc=>({...doc,formatVersion:11}),11:doc=>({...doc,formatVersion:12}),12:doc=>({...doc,formatVersion:13}),13:doc=>({...doc,formatVersion:14}),14:doc=>({...doc,formatVersion:15}),15:doc=>({...doc,formatVersion:16})};
const EMPTY={
 walletCards:()=>({cards:[],removed:[]}),cardEdits:()=>({schema:1,edits:[]}),cardProducts:()=>({schema:1,choices:[]}),
 paymentMarks:()=>({schema:1,marks:[]}),pointValues:()=>storedPointValues([]),reminderSettings:()=>normalizeSettings(null),
 favorites:()=>[],personalBenefits:()=>({schema:1,events:[]}),costLedger:()=>({schema:1,events:[]}),bankReadings:emptyReadings,cardMerges:()=>({schema:1,declined:[]}),
 plaidLinks:()=>({schema:1,links:[]}),rewardReadings:emptyRewardReadings,manualBalances:emptyManualBalances,offerReadings:emptyOfferReadings,changeLog:emptyChangeLog,
};
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);

/** Brings any backup up to the current version, with every section present. Throws `wallet_format_newer` (with `.version`) for a newer file. */
export function migrateWalletDocument(raw){
 if(!plain(raw))throw Error('invalid_wallet_document');
 let doc=raw;const from=raw.formatVersion===undefined?0:raw.formatVersion;
 if(!Number.isInteger(from)||from<0)throw Error('invalid_wallet_document');
 if(from>WALLET_FORMAT_VERSION){const e=Error('wallet_format_newer');e.version=from;throw e;}
 if(from>=8)doc=expandWalletWire(doc);
 for(let v=from;v<WALLET_FORMAT_VERSION;v++)doc=MIGRATIONS[v](doc);
 const out={...doc};for(const k of SECTIONS)if(out[k]===undefined)out[k]=EMPTY[k]();
 return sortedLedgers(out);
}
/** True when the file comes from a newer build: the page must not write and should ask for a reload. */
export const isNewerWalletDocument=raw=>plain(raw)&&Number.isInteger(raw.formatVersion)&&raw.formatVersion>WALLET_FORMAT_VERSION;

const sectionKeys=new Set([...SECTIONS,'formatVersion']);
const snapshotOf=doc=>Object.fromEntries(Object.entries(doc).filter(([k])=>!sectionKeys.has(k)));
const hasSnapshot=doc=>Array.isArray(doc.cards);

// Collected page content never stays in the stored import or leaves the device (#1012). A backup written by the
// extension carries it on its rows; the file itself is the user's and is not changed.
const URL_VALUE=/^\s*[a-z][a-z0-9+.-]*:\/\//i;
function withoutPageContent(value,inSources=false){
 if(Array.isArray(value))return value.map(v=>withoutPageContent(v,inSources));
 if(!plain(value))return value;
 const out={};
 for(const [k,v] of Object.entries(value)){
  const key=k.toLowerCase();
  if(FORBIDDEN_KEYS.includes(key))continue;
  // `fieldSources` says how a field was read; the bank page address it was read from stays out.
  if(inSources&&(key==='page'||key==='url'||(typeof v==='string'&&URL_VALUE.test(v))))continue;
  out[k]=withoutPageContent(v,inSources||key==='fieldsources');
 }
 return out;
}
/** Snapshot rows without page content. An offer's `summary` is the quoted page text (agentData.js), so it goes too. Idempotent. */
export function cleanSnapshot(rows){
 const out=withoutPageContent(rows);
 if(Array.isArray(out.offers))out.offers=out.offers.map(o=>{if(!plain(o))return o;const {summary,...rest}=o;return rest;});
 return out;
}
// The server takes no single value at the top level (a backup's `asOf` is one; the page derives it from the cards).
const uploadRows=rows=>Object.fromEntries(Object.entries(cleanSnapshot(snapshotOf(rows))).filter(([,v])=>v!==null&&typeof v==='object'));
/** Structure only; the caller may pass `knownCard` to apply the app's own bank and region lists. */
export function validateSnapshot(snap,{knownCard=()=>true}={}){
 for(const k of ['cards','rewards','transactions','offers','benefits','connections'])if(!Array.isArray(snap[k]))throw Error('invalid_snapshot');
 if(snap.cards.some(c=>!c||!c.id||!c.name||!knownCard(c)||(c.art&&!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg)$/.test(c.art))))throw Error('invalid_snapshot_card');
 if(new Set(snap.cards.map(c=>c.id)).size!==snap.cards.length)throw Error('duplicate_card_id');
}
const stringList=(v,max)=>Array.isArray(v)&&v.length<=max&&v.every(x=>typeof x==='string'&&x.length>0&&x.length<=100);
function validateRegistry(w){
 if(!plain(w)||!Array.isArray(w.cards)||!Array.isArray(w.removed)||w.removed.length>MAX_REMOVED||w.cards.length>MAX_CARDS)throw Error('invalid_wallet_cards');
 if(!w.removed.every(r=>plain(r)&&['id','bank','tail'].every(k=>typeof r[k]==='string'&&r[k].length<=100)))throw Error('invalid_wallet_cards');
}
const parse=(storage,key,fallback)=>{try{const v=JSON.parse(storage.getItem(key));return v??fallback}catch{return fallback}};

/**
 * The wallet as a document, built from this device's stores. `snapshot` is the bank snapshot the page shows;
 * without it the stored imported snapshot is used, and without either the document has no snapshot rows.
 * Without `snapshot` this is the document sync uploads, so it carries no page content; with it (a backup file) the
 * rows are as given.
 */
export async function readWalletDocument({storage,readBenefitEvents,readCostEvents,snapshot}){
 const rows=snapshot??parse(storage,IMPORT_KEY,null);
 const stored=parse(storage,FAVORITES_KEY,[]);
 const upload=snapshot===undefined;
 const doc={
  ...(plain(rows)?(upload?uploadRows(rows):snapshotOf(rows)):{}),
  formatVersion:WALLET_FORMAT_VERSION,
  walletCards:{cards:parse(storage,WALLET_CARDS_KEY,[]),removed:parse(storage,WALLET_REMOVED_KEY,[])},
  cardEdits:{schema:1,edits:readCardEdits(storage)},
  cardProducts:{schema:1,choices:readCardProductChoices(storage)},
  paymentMarks:{schema:1,marks:readPaymentMarks(storage)},
  pointValues:storedPointValues(readPointValueOverrides(storage)),
  reminderSettings:readSettings(storage),
  favorites:Array.isArray(stored)?stored.filter(x=>typeof x==='string'):[],
  personalBenefits:{schema:1,events:await readBenefitEvents()},
  costLedger:{schema:1,events:await readCostEvents()},
  bankReadings:readBankReadings(storage),
  cardMerges:{schema:1,declined:readDeclined(storage)},
  plaidLinks:{schema:1,links:readPlaidLinks(storage)},
  rewardReadings:readRewardReadings(storage),
  manualBalances:readManualBalances(storage),
  offerReadings:readOfferReadings(storage),
  changeLog:readChangeLog(storage),
 };
 return upload?withoutPageContent(doc):doc;
}

/** Start-up: an import stored by an older build still has page content on its rows. Writes only when something changes. */
export function cleanStoredImport(storage){
 const rows=parse(storage,IMPORT_KEY,null);
 if(!plain(rows))return;
 const clean=JSON.stringify(cleanSnapshot(rows));
 if(clean!==JSON.stringify(rows))storage.setItem(IMPORT_KEY,clean);
}

/**
 * Restores a document (any version) into this device's stores, merging with what is there as each module's own
 * merge does. Everything is validated before the first write; a newer file throws `wallet_format_newer` and writes nothing.
 * Returns the migrated document and the snapshot rows, if any.
 */
export async function writeWalletDocument(raw,{storage,importBenefitEvents,importCostEvents,knownCard}){
 const doc=migrateWalletDocument(raw);
 const snap=hasSnapshot(doc)?cleanSnapshot(snapshotOf(doc)):null;
 if(snap)validateSnapshot(snap,{knownCard});
 validateRegistry(doc.walletCards);
 if(!stringList(doc.favorites,MAX_FAVORITES))throw Error('invalid_favorites');
 validateCostBackup(doc.costLedger);
 const declined=mergeDeclinedPairs(readDeclined(storage),doc.cardMerges);
 const links=mergePlaidLinks(readPlaidLinks(storage),doc.plaidLinks);
 const edits=mergeCardEdits(readCardEdits(storage),doc.cardEdits);
 const choices=mergeCardProductChoices(readCardProductChoices(storage),doc.cardProducts);
 const {registry}=joinCards(parse(storage,WALLET_CARDS_KEY,[]),doc.walletCards.cards,{choices,declined});
 const marks=mergePaymentMarks(readPaymentMarks(storage),doc.paymentMarks);
 const values=mergePointValues(readPointValueOverrides(storage),doc.pointValues);
 // A backup without this section (an older export) must leave this device's reminders alone.
 const carriesSettings=plain(raw)&&raw.reminderSettings!==undefined;
 const settings=normalizeSettings(doc.reminderSettings);
 const favorites=[...new Set([...parse(storage,FAVORITES_KEY,[]).filter(x=>typeof x==='string'),...doc.favorites])];
 const hidden=parse(storage,WALLET_REMOVED_KEY,[]);
 // Importing a card is asking for it back: a removal of a card the document holds is lifted.
 const removed=liftRemoval([...hidden,...doc.walletCards.removed.filter(r=>!hidden.some(o=>o.id===r.id))],[...doc.walletCards.cards,...(snap?.cards||[])]);
 // The two IndexedDB ledgers validate and write in one transaction each; the small stores follow only if both succeeded.
 await importBenefitEvents(doc.personalBenefits);
 await importCostEvents(doc.costLedger);
 const set=(key,value)=>storage.setItem(key,JSON.stringify(value));
 if(snap)set(IMPORT_KEY,snap);
 set(WALLET_CARDS_KEY,registry);set(WALLET_REMOVED_KEY,removed);set(CARD_EDITS_KEY,edits);set(CARD_PRODUCT_KEY,choices);set(MERGE_DECLINED_KEY,{schema:1,declined});
 set(PAYMENT_MARKS_KEY,marks);set(POINT_VALUES_KEY,storedPointValues(values));if(carriesSettings)set(REMINDER_SETTINGS_KEY,settings);set(FAVORITES_KEY,favorites);
 savePlaidLinks(storage,links);
 // Readings a backup carries only add to or update this device's (the later reading of each field wins).
 storeBankReadings(storage,mergeBankReadings(readBankReadings(storage),doc.bankReadings));
 storeRewardReadings(storage,doc.rewardReadings);
 storeManualBalances(storage,doc.manualBalances);
 storeOfferReadings(storage,doc.offerReadings);
 storeChangeLog(storage,doc.changeLog,{held:new Set(registry.map(c=>c.id))});
 return {doc,snapshot:snap};
}

/**
 * Sync (walletSync.js): makes this device's stores equal to a merged document, deletions included, where an import
 * only adds. Validated as an import is, before the first write. The two event ledgers are unions in a merged
 * document whose records can have moved to another card id (a fold), so adding what is missing and accepting those
 * moves makes them equal. `from` is this device's document the sync started from (storeBankReadings). Stored snapshot rows are left alone when the document has none.
 */
export async function replaceWalletDocument(raw,{storage,importBenefitEvents,importCostEvents,knownCard,from=null}){
 const doc=migrateWalletDocument(raw);
 const snap=hasSnapshot(doc)?cleanSnapshot(snapshotOf(doc)):null;
 if(snap)validateSnapshot(snap,{knownCard});
 validateRegistry(doc.walletCards);
 mergeWalletCards({cards:[],connections:[]},doc.walletCards.cards);
 if(!stringList(doc.favorites,MAX_FAVORITES))throw Error('invalid_favorites');
 validateCostBackup(doc.costLedger);
 const edits=mergeCardEdits([],doc.cardEdits),choices=mergeCardProductChoices([],doc.cardProducts);
 const marks=mergePaymentMarks([],doc.paymentMarks),values=mergePointValues([],doc.pointValues);
 const declined=mergeDeclinedPairs([],doc.cardMerges);
 const links=normalizePlaidLinks(plaidLinksSection(doc.plaidLinks));
 await importBenefitEvents(doc.personalBenefits,{moves:true});
 await importCostEvents(doc.costLedger,{moves:true});
 const set=(key,value)=>storage.setItem(key,JSON.stringify(value));
 if(snap)set(IMPORT_KEY,snap);
 set(WALLET_CARDS_KEY,doc.walletCards.cards);set(WALLET_REMOVED_KEY,doc.walletCards.removed);set(CARD_EDITS_KEY,edits);set(CARD_PRODUCT_KEY,choices);set(MERGE_DECLINED_KEY,{schema:1,declined});
 set(PAYMENT_MARKS_KEY,marks);set(POINT_VALUES_KEY,storedPointValues(values));set(REMINDER_SETTINGS_KEY,normalizeSettings(doc.reminderSettings));set(FAVORITES_KEY,doc.favorites);
 savePlaidLinks(storage,links);
 storeBankReadings(storage,cleanReadings(doc.bankReadings),{replace:true,from:from?.bankReadings});
 storeRewardReadings(storage,cleanRewardReadings(doc.rewardReadings),{replace:true});
 storeManualBalances(storage,cleanManualBalances(doc.manualBalances),{replace:true});
 storeOfferReadings(storage,cleanOfferReadings(doc.offerReadings),{replace:true});
 storeChangeLog(storage,doc.changeLog,{replace:true});
 return doc;
}

// Import error code -> zh-CN message key (translated by t() in the UI; keys live in src/i18n/app.json).
export const WALLET_IMPORT_ERRORS={
 invalid_snapshot:'请选择 Cardybara · 卡疲扒拉 导出的完整快照',
 invalid_snapshot_card:'卡片信息或图片路径格式不正确',
 duplicate_card_id:'卡片 ID 不能重复',
 invalid_wallet_cards:'备份里的钱包卡片记录格式不正确；这次没有写入任何数据。',
 invalid_favorites:'备份里的收藏列表格式不正确；这次没有写入任何数据。',
 invalid_wallet_document:'备份文件格式不正确；这次没有写入任何数据。',
};
export const walletImportErrorKey=code=>WALLET_IMPORT_ERRORS[code]||null;
