// What the "数据读取支持" table may claim per bank. The only input is each bank's `evidence` in
// extension-next/providers.js; no bank name decides the text. Real-account evidence and synthetic-page
// coverage are separate statements (#17 item 6, #891). `live` marks levels backed by a real account;
// only those may say amounts were verified live. Strings are zh-CN catalog keys (src/i18n/banks.json).
// A level moves up only with a record of the real run (an acceptance record, doc or merged PR).
import {PROVIDERS} from '../extension-next/providers.js';

export const LIVE_TEXT='已在一个开发账户上实测部分金额';
export const NOT_LIVE_TEXT='未在真实账户上验证';

export const EVIDENCE_LEVELS={
 'one-account':{live:true,real:LIVE_TEXT,synthetic:'另有脱敏样本和合成页面测试'},
 'synthetic-e2e':{live:false,real:NOT_LIVE_TEXT,synthetic:'只在合成页面上检查：脱敏样本、Chrome 页面测试和安装包 E2E'},
 'fixture-only':{live:false,real:NOT_LIVE_TEXT,synthetic:'只用脱敏样本测试'},
 unverified:{live:false,real:NOT_LIVE_TEXT,synthetic:'尚未完成验收'}
};

export function evidenceLevel(bank,providers=PROVIDERS){
 const level=providers[bank]?.evidence,entry=Object.hasOwn(EVIDENCE_LEVELS,String(level))?EVIDENCE_LEVELS[level]:null;
 if(!entry)throw new Error(`No evidence label for ${bank}: ${level}`);
 return {level,...entry};
}

// Rows as zh-CN keys; the panel translates them.
export const evidenceRows=(banks,providers=PROVIDERS)=>banks.map(bank=>{const {level,live,real,synthetic}=evidenceLevel(bank,providers);return {bank,key:bank,level,live,real,synthetic,other:'已接入统一刷新，实际结果待核对'};});
