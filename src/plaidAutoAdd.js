// When Plaid's unmatched cards may become wallet cards on their own (#535), and which ones (#853). Apart from
// plaidCards.js, which walletSync.js imports, so this can read the sync state without a cycle.
import {readSyncState,readSessionToken} from './walletSync.js';
import {matchPlaidCards,plaidCardsToAdd} from './plaidCards.js';
import {applyCardEdits} from './cardEdits.js';

/**
 * With sync on and signed in, auto-add waits for this page's first completed wallet sync: until the document is down,
 * a card removed or manually linked (#803) on another device is unknown here. Signed out or sync off, nothing waits.
 */
export const plaidAddHeld=(storage,syncSettled)=>!syncSettled&&readSyncState(storage).on&&!!readSessionToken(storage);

/**
 * plaidCardsToAdd for the wallet as shown (`cards`, edits applied) plus the stored `registry`. A sync writes the
 * registry before the page's cards are reloaded, so a synced link to a card only the registry has must pair too.
 */
export function plaidAdds({cards=[],registry=[],cardEdits=[],plaidCards=[],links=[],dismissed=[],removed=[],bankPages=false}){
 const shown=new Set(cards.map(c=>c.id));
 const pairs=matchPlaidCards([...cards,...applyCardEdits(registry.filter(c=>!shown.has(c.id)),cardEdits)],plaidCards,links);
 return plaidCardsToAdd({walletCards:[...cards,...registry],plaidCards,pairs,dismissed,removed,bankPages});
}
