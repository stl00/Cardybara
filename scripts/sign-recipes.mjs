// Signs recipes/recipes.json for the connector (#1125). Runs in CI's protected `recipes` environment
// (.github/workflows/recipes.yml); the private key never leaves that environment and is never printed.
//
//   RECIPE_SIGNING_KEY='<private JWK>' node scripts/sign-recipes.mjs <out.json>
//       Validates recipes/recipes.json against the packaged allow-list (extension-next/recipes-packaged.js), checks that
//       its version is newer than the packaged one, and writes the signed document {schema, payload, signature}.
//   node scripts/sign-recipes.mjs --generate-key <private-key-file>
//       Owner only, once, on the owner's own machine: writes a new P-256 private JWK to the file (mode 600) and prints
//       only the public JWK, which goes into extension-next/recipe-key.js through a normal PR.
//
// Owner steps to turn remote recipes on (nothing changes until all are done; without them the connector uses only
// its packaged recipes):
//  1. On your own machine, outside the repository: node scripts/sign-recipes.mjs --generate-key ~/cardybara-recipe-key.jwk
//  2. GitHub > Settings > Environments > New environment `recipes`, with required reviewer = you and deployment
//     branches = main only. Add the secret RECIPE_SIGNING_KEY = the file's content, and the secret
//     CLOUDFLARE_API_TOKEN = a token with Workers KV Storage: Edit only. Then delete the local key file.
//  3. Ask Claude to put the printed public JWK into extension-next/recipe-key.js (PR); it ships with the next package.
//  4. To publish: bump `version` in recipes/recipes.json in a merged PR, then run the `Publish recipes` workflow.
import {readFileSync,writeFileSync} from 'node:fs';
import {PACKAGED_RECIPES} from '../extension-next/recipes-packaged.js';
import {allowList,payloadProblems} from '../extension-next/recipe-core.js';

const b64url=bytes=>Buffer.from(bytes).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

/** The signed document for `payloadText`, held to the allow-list of `packaged`. Throws with a reason, never the key. */
export async function signRecipes(payloadText,privateJwk,{packaged=PACKAGED_RECIPES,subtle=globalThis.crypto.subtle}={}){
 const payload=JSON.parse(payloadText),problems=payloadProblems(payload,allowList(packaged));
 if(problems.length)throw Error('recipes rejected: '+problems.join(', '));
 if(payload.version<=packaged.version)throw Error('recipes rejected: version must be newer than the packaged '+packaged.version);
 let key;
 try{key=await subtle.importKey('jwk',privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);}catch{throw Error('signing key unusable');}
 const signature=await subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(payloadText));
 return {schema:1,payload:payloadText,signature:b64url(new Uint8Array(signature))};
}

async function main(argv){
 if(argv[0]==='--generate-key'){
  if(!argv[1])throw Error('usage: --generate-key <private-key-file>');
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  writeFileSync(argv[1],JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey)),{mode:0o600,flag:'wx'});
  const {kty,crv,x,y}=await crypto.subtle.exportKey('jwk',pair.publicKey);
  console.log(JSON.stringify({kty,crv,x,y}));
  return;
 }
 if(!argv[0])throw Error('usage: sign-recipes.mjs <out.json>');
 const secret=process.env.RECIPE_SIGNING_KEY;
 if(!secret)throw Error('RECIPE_SIGNING_KEY is not set');
 let jwk;try{jwk=JSON.parse(secret);}catch{throw Error('RECIPE_SIGNING_KEY is not a JWK');}
 const text=JSON.stringify(JSON.parse(readFileSync(new URL('../recipes/recipes.json',import.meta.url),'utf8')));
 const doc=await signRecipes(text,jwk);
 writeFileSync(argv[0],JSON.stringify(doc));
 console.log(JSON.stringify({version:JSON.parse(text).version,bytes:text.length}));
}
if(process.argv[1]&&import.meta.url.endsWith(process.argv[1].split('/').pop()))main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exit(1);});
