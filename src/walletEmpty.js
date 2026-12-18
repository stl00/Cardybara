// Whether this device holds a wallet of its own (stl00/Cardybara#1179). The account switch guard only asks the user when
// there is something to merge, so a fresh browser profile signs in to another account without a question.
import {readWalletDocument} from './walletDocument.js';
import {stableJson} from './walletSync.js';

const blank=()=>({getItem:()=>null,setItem:()=>{},removeItem:()=>{}});
/** True when the wallet document read from `storage` equals the one an empty device reads. Any setting counts as content. */
export async function localWalletEmpty({storage=globalThis.localStorage,readBenefits,readCosts}){
 const empty=await readWalletDocument({storage:blank(),readBenefitEvents:async()=>[],readCostEvents:async()=>[]});
 const mine=await readWalletDocument({storage,readBenefitEvents:readBenefits,readCostEvents:readCosts});
 return stableJson(mine)===stableJson(empty);
}
