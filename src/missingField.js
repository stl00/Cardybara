import {t} from './i18n';
import {fieldReason} from './fieldReason.js';

// How a screen words one field by its reason (#1340). The reason comes from fieldReason(); screens never choose their own word.
// bank_says_none has no text here: the bank's own wording is shown as before.

/** Detail and payments row: the sentence for a missing field. `typeable` says the bill editor can take the value. */
export function missingText(reason,{typeable=true}={}){
 if(reason==='not_automatic')return typeable?t('不支持自动读取 · 可手动填写'):t('不支持自动读取');
 if(reason==='not_read_yet')return t('尚未读取');
 // Only with a run that opened the card's page and saw no wording for the field (completeness.js notPrinted).
 if(reason==='not_printed')return t('银行没有显示这一项');
 if(reason==='not_found')return t('上次读取没有找到这一项');
 return null;
}
/** Tile: the short word that replaces the amount when there is none. Null leaves the tile's own "pending" word. */
export function tileMissing(reason){
 if(reason==='not_automatic')return t('手动管理');
 if(reason==='not_read_yet')return t('尚未读取');
 return null;
}
/** "Entered by you · date" for a value the user typed, never worded as a bank reading. */
export function typedNote(card,field){
 const r=fieldReason(card,field);
 return r.reason==='value'&&r.source==='entered'?t('你填写的 · {0}',[String(r.readAt||'').slice(0,10)||t('未知')]):null;
}
