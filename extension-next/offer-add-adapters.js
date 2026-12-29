// The per-bank add_offer page adapters (#1231 Amex US registered; #1232 Chase still to come) register here. An adapter turns a card the connector
// knows ({id, tail, ...}) into what addOfferInPage needs: {sel, addPrefix, cardLabel}, the selectors and the exact visible
// card label of the bank page. A bank whose adapter has not landed has none, and an add request for it is refused with
// `not_supported` before any page is touched.
// Amex US (#1231). The same two anchors the reader already relies on (recipes-packaged.js, steps `offers` and
// `offerLabels`): the offer-info region of one offer, and its `Add to card offer: <merchant>` button. The card is the
// account switcher's own label (`-<tail>`), which must be the only one shown. The row counts as added once it shows an
// element labelled `Added to Card` or `Registered to Card` (the reader's own words for an added offer). The real page's
// after-add shape is confirmed only by the owner spot-check on one real card (see the PR), never by fixtures.
const AMEX_US_SEL=Object.freeze({
 card:'button[aria-label="open_title"]',
 row:'[aria-label="offer info"]',
 merchant:'p',
 value:'p',
 add:'button[aria-label^="Add to card offer:"]',
 added:'[aria-label="Added to Card"],[aria-label="Registered to Card"]',
});
export const AMEX_US_ADD_PREFIX='Add to card offer: ';
const amexUs=card=>{
 const tail=card&&typeof card.tail==='string'?card.tail:'';
 if(!/^\d{4,6}$/.test(tail))return null;
 return {sel:{...AMEX_US_SEL},addPrefix:AMEX_US_ADD_PREFIX,cardLabel:'-'+tail};
};
export const ADD_OFFER_ADAPTERS={'Amex US':amexUs};
export const addOfferAdapter=(bank,card)=>{
 const make=Object.hasOwn(ADD_OFFER_ADAPTERS,bank)?ADD_OFFER_ADAPTERS[bank]:null;
 const a=typeof make==='function'?make(card):null;
 return a&&typeof a.cardLabel==='string'&&a.sel&&typeof a.sel==='object'?a:null;
};
