// What the PWA can say about the connector (#1225), from state it already holds: no polling of bank pages.
// `extension` is set once the connector answered (either protocol); `collectorState` only by the current protocol's
// snapshot (schema 2). A connector that answered without a snapshot is an older version.
export const connectorStatus=({collects,extension,collectorState})=>!collects?'none':collectorState?'connected':extension?'older':'none';

// What a connector read covers, by kind. The defaults are what this build reads; a connector that reports its own
// `capabilities` (booleans per kind) in its snapshot overrides them, so the list follows the connector version.
// Offers stay "not yet" until a connector says otherwise (#1122, #1123). Nothing here can add or activate anything.
export const DEFAULT_READS={statement:true,points:true,offers:false};
export const connectorReads=collectorState=>{
 const reported=collectorState?.capabilities;
 return Object.fromEntries(Object.entries(DEFAULT_READS).map(([kind,on])=>[kind,typeof reported?.[kind]==='boolean'?reported[kind]:on]));
};

/** Bill fields the bank's page does not print for this card, from the newest run that covered it (completeness.js notPrinted). */
export function notPrintedFields(collectorState,card){
 const jobs=[(collectorState?.run?.jobs||[]).find(j=>j.bank===card?.bank),collectorState?.lastBankJobs?.[card?.bank]];
 for(const job of jobs){const own=job?.sections?.card?.coverage?.find(c=>c?.cardId===card.id);if(own)return Array.isArray(own.notPrinted)?own.notPrinted:[];}
 return [];
}
