// The per-bank add_offer page adapters (#1231 Amex US, #1232 Chase) register here. An adapter turns a card the connector
// knows ({id, tail, ...}) into what addOfferInPage needs: {sel, addPrefix, cardLabel}, the selectors and the exact visible
// card label of the bank page. Until a bank's adapter lands there is none, and an add request for it is refused with
// `not_supported` before any page is touched.
export const ADD_OFFER_ADAPTERS={};
export const addOfferAdapter=(bank,card)=>{
 const make=Object.hasOwn(ADD_OFFER_ADAPTERS,bank)?ADD_OFFER_ADAPTERS[bank]:null;
 const a=typeof make==='function'?make(card):null;
 return a&&typeof a.cardLabel==='string'&&a.sel&&typeof a.sel==='object'?a:null;
};
