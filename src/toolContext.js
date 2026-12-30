// The wallet the tools run on, built from a wallet document (stl00/Cardybara#1396). The page builds the same thing from its own
// storage, so a tool gives one answer whether it runs in the page or, on the synced document, in the Worker.
//
// Nothing here touches a browser API, and nothing in the Worker may import it when the script starts: it loads the card
// catalogue and the knowledge (docs/GATEWAY.md, "Startup and plan").
import {migrateWalletDocument} from './walletDocument.js';
import {mergeWalletCards,withFoldedRows,withoutRemoved} from './walletRegistry.js';
import {CARD_EDITS_KEY,readCardEdits,applyCardEdits} from './cardEdits.js';
import {CARD_PRODUCT_KEY,readCardProductChoices,applyCardProductChoices} from './cardProductChoice.js';
import {POINT_VALUES_KEY,readPointValueOverrides} from './pointValues.js';
import {presentCard} from './cardName.js';
import {heldCards,closedCards,heldWallet} from './heldCards.js';
import {applyRewardReadings} from './rewardReadings.js';
import {applyManualBalances,standingManualBalances} from './manualBalances.js';
import {rewardAccounts} from './rewardAccounts.js';
import {validatePersonalEvent} from './personalBenefits.js';
import {isRealDate,addDays} from './tripDates.js';
import {namedForTools} from './walletSummary.js';

/** The wallet as the user sees it: their edits, then the card types they chose, then the name shown. The page uses this too. */
export const walletAsShown=(wallet,{edits,choices,language})=>({...wallet,cards:applyCardProductChoices(applyCardEdits(wallet.cards,edits),choices).map(c=>presentCard(c,language))});

// A section goes through the reader its device store uses, so a damaged row is dropped here exactly as on the page.
const stored=(key,value)=>({getItem:k=>k===key?JSON.stringify(value):null});

/**
 * The tool context of a wallet document, in any version `migrateWalletDocument` reads and in the short sync form too.
 * `day` is the user's calendar day: the caller must know it, since a server's own day can be the wrong one. A hidden card is in
 * neither list. Throws `wallet_format_newer` for a document from a newer build, and `invalid_day`.
 */
export function walletToolContext(raw,{day,language='zh-CN'}={}){
 if(!isRealDate(day))throw Error('invalid_day');
 const doc=migrateWalletDocument(raw),{cards:registry,removed}=doc.walletCards;
 const opts={choices:doc.cardProducts.choices,declined:doc.cardMerges.declined};
 const base=mergeWalletCards(withFoldedRows(withoutRemoved({...doc,cards:Array.isArray(doc.cards)?doc.cards:[]},removed,registry),registry,opts),registry,opts);
 const read=applyManualBalances(applyRewardReadings(base,doc.rewardReadings),doc.manualBalances);
 const shown=walletAsShown(read,{edits:readCardEdits(stored(CARD_EDITS_KEY,doc.cardEdits.edits)),choices:readCardProductChoices(stored(CARD_PRODUCT_KEY,doc.cardProducts.choices)),language});
 return {
  cards:namedForTools(heldCards(shown.cards)),closed:namedForTools(closedCards(shown.cards)),
  // Checked when they were saved. A device can be a day ahead of the day given here, and one such mark must not lose the rest.
  events:doc.personalBenefits.events.map(e=>validatePersonalEvent(e,{today:addDays(day,1)})),
  pointValues:readPointValueOverrides(stored(POINT_VALUES_KEY,doc.pointValues)),
  balances:standingManualBalances(rewardAccounts(heldWallet(shown))),
  day,language,
 };
}
