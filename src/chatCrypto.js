// The keys and ciphertext of the synced chat history (stl00/Cardybara#1227). Everything here runs in the browser: the gateway
// gets only what wrapKey and sealTurn return, and can open neither.
//
// One random 256-bit chat key per account. Two keys are derived from it with HKDF: one encrypts turns (AES-GCM), one names
// them (HMAC), so the same finished turn has the same id on every device and sending it twice stores it once, while the id
// tells the server nothing about the text. The chat key itself is stored only wrapped: under the recovery code, and, where the
// browser has the WebAuthn PRF extension, under a secret only the user's passkey can produce.
const encoder=new TextEncoder(),decoder=new TextDecoder();
const subtle=()=>globalThis.crypto.subtle;
const random=n=>globalThis.crypto.getRandomValues(new Uint8Array(n));
export const toB64u=buf=>{const bytes=new Uint8Array(buf);let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
export const fromB64u=s=>Uint8Array.from(atob(String(s).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));

// Crockford's base 32: no I, L, O or U, so a code copied by hand survives. 15 random bytes (120 bits) make 24 characters, far
// beyond guessing even for whoever holds the wrapped key, so no slow password hash is needed.
const ALPHABET='0123456789ABCDEFGHJKMNPQRSTVWXYZ',CODE_BYTES=15,CODE_CHARS=24;
export function newRecoveryCode(){
 let bits='';for(const b of random(CODE_BYTES))bits+=b.toString(2).padStart(8,'0');
 return bits.match(/.{5}/g).map(x=>ALPHABET[parseInt(x,2)]).join('').match(/.{4}/g).join('-');
}
/** The bytes of a typed code, or null. Case, spaces and dashes do not matter; O reads as 0, I and L as 1. */
export function readRecoveryCode(text){
 const s=String(text||'').toUpperCase().replace(/[\s\-–—]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1');
 if(s.length!==CODE_CHARS||[...s].some(c=>!ALPHABET.includes(c)))return null;
 return Uint8Array.from([...s].map(c=>ALPHABET.indexOf(c).toString(2).padStart(5,'0')).join('').match(/.{8}/g),b=>parseInt(b,2));
}

const derive=async(secret,salt,info,algorithm,usages)=>subtle().deriveKey({name:'HKDF',hash:'SHA-256',salt,info:encoder.encode(info)},await subtle().importKey('raw',secret,'HKDF',false,['deriveKey']),algorithm,false,usages);
export const newChatKey=()=>({keyId:toB64u(random(16)),raw:random(32)});
const wrappingKey=(secret,salt,usage)=>derive(secret,salt,'chat-sync/wrap/1',{name:'AES-GCM',length:256},[usage]);
const wrapData=(keyId,id)=>encoder.encode('wrap|'+keyId+'|'+id);
/** The chat key encrypted under `secret`; `id` is 'code' or the passkey's credential id. */
export async function wrapKey(raw,secret,keyId,id){
 const salt=random(16),iv=random(12);
 return {id,salt:toB64u(salt),iv:toB64u(iv),data:toB64u(await subtle().encrypt({name:'AES-GCM',iv,additionalData:wrapData(keyId,id)},await wrappingKey(secret,salt,'encrypt'),raw))};
}
/** The chat key, or an error 'wrong_secret' when `secret` is not the one it was wrapped under. */
export async function unwrapKey(wrap,secret,keyId){
 try{return new Uint8Array(await subtle().decrypt({name:'AES-GCM',iv:fromB64u(wrap.iv),additionalData:wrapData(keyId,wrap.id)},await wrappingKey(secret,fromB64u(wrap.salt),'decrypt'),fromB64u(wrap.data)));}
 catch{throw Error('wrong_secret');}
}
/** What a device keeps: two keys the browser will use but never hand back. */
export async function deviceKeys(raw){
 const salt=new Uint8Array(32);
 return {
  seal:await derive(raw,salt,'chat-sync/turn/1',{name:'AES-GCM',length:256},['encrypt','decrypt']),
  name:await derive(raw,salt,'chat-sync/id/1',{name:'HMAC',hash:'SHA-256',length:256},['sign']),
 };
}
/** The id of a finished turn: the same conversation, question and answer (and how many times it came before) give the same id. */
export const turnId=async(keys,conversationId,question,answer,nth)=>toB64u(await subtle().sign('HMAC',keys.name,encoder.encode(JSON.stringify([conversationId,question,answer,nth]))));
// Bound to its key, conversation and id, so the server cannot pass one turn off as another.
const turnData=(keyId,conversationId,id)=>encoder.encode('turn|'+keyId+'|'+conversationId+'|'+id);
export async function sealTurn(keys,keyId,conversationId,id,payload){
 const iv=random(12);
 return {iv:toB64u(iv),data:toB64u(await subtle().encrypt({name:'AES-GCM',iv,additionalData:turnData(keyId,conversationId,id)},keys.seal,encoder.encode(JSON.stringify(payload))))};
}
/** The turn's content, or null when it does not open: another key, or changed on the way. */
export async function openTurn(keys,keyId,{conversationId,turnId:id,iv,data}){
 try{return JSON.parse(decoder.decode(await subtle().decrypt({name:'AES-GCM',iv:fromB64u(iv),additionalData:turnData(keyId,conversationId,id)},keys.seal,fromB64u(data))));}catch{return null;}
}

// The passkey's secret (WebAuthn PRF). The input is fixed: the output already differs per passkey.
const PRF_INPUT=encoder.encode('chat-sync/passkey/1');
/**
 * Asks for one of these passkeys and returns {id, secret}. Throws 'cancelled' when the prompt was dismissed and
 * 'prf_unsupported' when the browser or this passkey cannot give a secret. The assertion itself is not used or sent.
 */
export async function passkeySecret(ids,credentials=globalThis.navigator?.credentials){
 let cred;
 try{cred=await credentials.get({publicKey:{challenge:random(32),timeout:300000,userVerification:'required',allowCredentials:ids.map(id=>({type:'public-key',id:fromB64u(id)})),extensions:{prf:{eval:{first:PRF_INPUT}}}}});}catch{cred=null;}
 if(!cred)throw Error('cancelled');
 const first=cred.getClientExtensionResults?.().prf?.results?.first;
 if(!first)throw Error('prf_unsupported');
 return {id:cred.id,secret:new Uint8Array(first)};
}
