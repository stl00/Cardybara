// The synthetic wallet every secret of which carries a marker (tests/tool-contract.test.mjs, tests/gateway-mcp.test.mjs).
import {WALLET_FORMAT_VERSION} from '../../src/walletDocument.js';
import {newWalletCard} from '../../src/walletRegistry.js';
// Everything the outside must never see carries a marker. Numbers are odd enough not to appear by chance.
export const secrets={tail:'70707',bankTail:'8181',balance:91827.36,statement:81726.35,minimum:717.17,limit:616161.61,typedPoints:424242,readPoints:646464,transaction:'SECRET-MERCHANT',amount:5151.51,offer:'SECRET-OFFER',evidence:'SECRET-EVIDENCE',plaid:'SECRET-PLAID',hidden:'Secret Hidden Card',hiddenTail:'60606',cardId:'secret-gold-id',nickname:'Nickname 70707'};
export const secretDocument=()=>{
 const money={balance:secrets.balance,statement:secrets.statement,minimum:secrets.minimum,creditLimit:secrets.limit,available:secrets.limit,due:'2026-12-30',updated:'2026-12-20'};
 const row={sourceDate:'2026-12-20',currency:'USD'};
 return {formatVersion:WALLET_FORMAT_VERSION,
  cards:[{id:'secret-csr-id',name:`Sapphire Reserve (...${secrets.bankTail})`,bank:'Chase',region:'US',currency:'USD',tail:secrets.bankTail,identitySource:'bank-page',...money,plaid:{itemId:secrets.plaid,accountId:secrets.plaid,accountName:secrets.plaid}}],
  rewards:[{id:'us-mr',label:'Membership Rewards',amount:secrets.readPoints,date:'2026-12-01'}],connections:[],
  transactions:[{id:'t1',card:'secret-csr-id',description:secrets.transaction,amount:secrets.amount,date:'2026-12-19',...row}],
  offers:[{name:secrets.offer,card:'secret-csr-id',status:'available',...row}],
  benefits:[{name:secrets.evidence,card:'secret-csr-id',used:secrets.amount,...row}],
  walletCards:{cards:[newWalletCard({bank:'Amex US',name:'American Express Gold Card',tail:secrets.tail},secrets.cardId),newWalletCard({bank:'Amex HK',name:secrets.hidden,tail:secrets.hiddenTail},'secret-hidden-id'),newWalletCard({bank:'Amex US',name:'The Platinum Card',tail:'50505'},'secret-closed-id')],removed:[]},
  cardEdits:{schema:1,edits:[{cardId:secrets.cardId,name:secrets.nickname,feeDate:{month:3,day:9,year:2024},bill:{at:'2026-12-20T00:00:00.000Z',statement:secrets.statement,minimum:secrets.minimum}},{cardId:'secret-hidden-id',hidden:true},{cardId:'secret-closed-id',closed:{on:'2026-05-01'}}]},
  cardProducts:{schema:1,choices:[{cardId:secrets.cardId,productId:'amex-us-us-american-express-gold-card'},{cardId:'secret-hidden-id',productId:'amex-hk-hk-american-express-explorer-credit-card'}]},
  plaidLinks:{schema:1,links:[{key:secrets.plaid,cardId:secrets.cardId}]},
  bankReadings:{schema:1,banks:{Chase:{attemptedAt:'2026-12-20T00:00:00.000Z',status:'updated',patches:[{id:'secret-csr-id',capturedAt:'2026-12-20T00:00:00.000Z',fields:{balance:secrets.balance}}]}}},
  manualBalances:{schema:1,rows:[{card:secrets.cardId,programmeId:'programme.amex-membership-rewards-us',amount:secrets.typedPoints,at:'2026-12-20T00:00:00.000Z'}]},
  rewardReadings:{schema:1,rows:[{card:'secret-csr-id',bank:'Chase',label:'Ultimate Rewards',amount:secrets.readPoints,unit:'points',capturedAt:'2026-12-22T00:00:00.000Z',method:'rules'}]}};
};
