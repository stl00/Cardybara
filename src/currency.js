// The one place that says how a currency is written in front of an amount (#1378). Do not add another copy of this table in
// a view: import currencySymbol. A currency not listed is written as its code, so an amount is never shown without one.
export const CURRENCY_SYMBOLS=Object.freeze({USD:'US$',HKD:'HK$',CAD:'CA$',GBP:'£',CNY:'CN¥'});
/**
 * The text before an amount of `code`. `usd` replaces the US dollar's mark where the surrounding text already says it is
 * dollars (a bare "$"). Unknown or missing codes give their own code, or '' when there is none.
 */
export const currencySymbol=(code,{usd}={})=>code==='USD'&&usd?usd:(typeof code==='string'&&Object.hasOwn(CURRENCY_SYMBOLS,code)?CURRENCY_SYMBOLS[code]:code||'');
