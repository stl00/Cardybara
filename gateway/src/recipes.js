// GET /v1/connector/recipes (#1125): the signed bank reading recipe document, as CI published it to the KV key below
// (scripts/sign-recipes.mjs). The gateway only passes it on: it holds no signing key and does not vouch for it; the
// connector checks the signature against the public key in its package. A missing, oversized or malformed value
// answers 204, and the connector keeps its packaged recipes.
export const RECIPES_KEY='connector:recipes';
export const RECIPES_MAX_BYTES=131072;
/** The stored text as {schema, payload, signature}, or null when it is not exactly that shape. */
export function signedRecipes(text){
 if(typeof text!=='string'||!text||text.length>RECIPES_MAX_BYTES)return null;
 let doc;try{doc=JSON.parse(text);}catch{return null;}
 if(!doc||typeof doc!=='object'||Array.isArray(doc))return null;
 const keys=Object.keys(doc).sort().join(',');
 if(keys!=='payload,schema,signature'||doc.schema!==1||typeof doc.payload!=='string'||typeof doc.signature!=='string'||!/^[A-Za-z0-9_-]{80,100}$/.test(doc.signature))return null;
 return {schema:1,payload:doc.payload,signature:doc.signature};
}
export async function readRecipes(env){
 let text=null;try{text=await env?.INVITES?.get(RECIPES_KEY);}catch{}
 return signedRecipes(text);
}
