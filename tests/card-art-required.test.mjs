import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cardProducts} from '../src/productCatalog.js';
// #1355: every card in the library has issuer card art. The backlog lists the products that had none when the rule landed (152 ids on 2026-12-24; the issue counted 145 on 12-22). It may only shrink.
const backlog=JSON.parse(readFileSync(new URL('../src/data/card-art-backlog.json',import.meta.url),'utf8'));
const SEEDED_COUNT=152;
// sha256 prefixes (12 hex) of the seeded ids.
const SEED_HASHES=[
'b5cec07b11e4','a4fdc3768546','b2ae042cee2d','87dd5f4630ee','eb161c5125f1','742bd20660ba','5264959536eb',
'677ef65d4c16','cf3d067b9f45','9d262d11a881','957768584cc5','e5a319e6c57a','5e8f6d51abd8','4bbf4c591383',
'000b60634c9a','65e3d6670ea2','1a7081a950c3','ccdd815e7b09','8af206ba8fa5','e6e46b086099','8e3c609cc2c7',
'1c5f9d110b60','fcbcd9ce0e6e','697e84618ac1','37a239e181c6','3a8a0f920523','c0920cc6f1f8','188fab0b5026',
'ca987bb4e6c9','8dc301ef9bbb','50386a98d5d1','5e50902450fd','3233ed6c3401','02cf9bdc98fe','298457884e51',
'2bddf44a82b5','39af509b51a0','3dc2aef428c1','0e4d9742deb1','fed21e315c52','6a346542a81b','e432a9c94621',
'310e6e34b5a7','d71ba99d9dd4','dce4dd7a55ff','eb4e605ebec5','0493c4ff3796','8a3ba3060a23','2f76fcac2bcb',
'f6be428c1de0','d2c9ad0396b2','05ac8408dd36','ace744728766','87b393ee6c69','ff3f8f5169e2','a6778b56499f',
'47af203146dd','df4e0fcefd9a','5c267293b65a','1871fd66cbbd','8049725fadc1','02fb1bd8c21f','f5e9c159313c',
'38d097f57807','f99d2d323674','547a579bf50e','907054b22edb','5b340f691d9c','b160d85e948b','a5237770fb36',
'310ec8308f9b','0bf79348a7aa','b26b0721ad85','b9af1fb1cc34','b86acd3abb6d','c703dfc95ee9','e914e9864a88',
'bf4ff7e3b233','02eb9c81935c','e98e7669abeb','0ef8f5c6fa67','cd3ef33e09db','eea70f17042d','ace961d34e26',
'8ed58af1662f','9f46390e38f8','a41138ea95fd','a0a561e26c0e','cd8d38b917f6','46ac0a1cc502','ed1c93c90dfc',
'029cfc659941','baa903440813','6c45a0cf26c7','392d1d4a06df','f6c774e9e35f','80395df4f714','8333d49a81fa',
'014069d5e85a','b15832ea6ba5','908bda06fdb6','cb392c6d78fd','e38ffe2eb092','269eba153c22','c3305f84ec5c',
'09f2e1ff610b','8c58105a5a2c','fc83a305d4c0','f0d68b5ffca0','34340aa99c43','6fb6a351f075','6935ea4ceca6',
'bccdb479d5c0','2a6c28bcb0ee','d771a86eabdb','1324312215dc','bda33f4e3519','b138075c6ada','8e462ddd1597',
'6f499ad4b1d2','402301650192','8656da7bc237','27b530d3af59','d1fa6a7e0cb8','25c594579000','b25ab094b4b5',
'8012ee4da858','eeade1a83424','3108d65ddcb9','d1f4429de202','f261af01db40','02326e3d2d47','0e82b8e48b91',
'2770bd4fe2c8','584cb6dedb2b','d66e1bb96e12','c095303e984f','2e294606f8bc','d55050d947f9','df4668fe15ae',
'c66d4a6f7964','3c2e0088302c','a98b4a9f46f8','59aa5adbaaab','f8d22500c0a0','db7a1aa66409','e048ec795eb3',
'37c6b8fc147f','c899b1b13865','df06dab8143e','964052cde9b7','56434869b5a5'
];
export const RULE='every card added to the library needs the issuer\'s own card art (docs/CARD_CATALOGUE.md); a card whose issuer publishes no identifiable image is not added';
// Returns the problems found as messages naming the product and the rule.
export function checkCardArt(products,list){
 const errors=[],ids=new Set(products.map(p=>p.id)),listed=new Set(list);
 for(const p of products)if(!p.art&&!listed.has(p.id))errors.push(`${p.id} has no card art and is not in the backlog: ${RULE}`);
 for(const id of list){
  if(!ids.has(id))errors.push(`${id} is in the art backlog but no longer exists: remove it from src/data/card-art-backlog.json`);
  else if(products.find(p=>p.id===id).art)errors.push(`${id} now has card art: remove it from src/data/card-art-backlog.json`);
 }
 return errors;
}
test('a synthetic new product without art fails with a message naming the product and the rule',()=>{
 const errors=checkCardArt([{id:'synthetic-new-card'}],[]);
 assert.equal(errors.length,1);assert.ok(errors[0].includes('synthetic-new-card'));assert.ok(errors[0].includes('card art'));assert.ok(errors[0].includes('not added'));
});
test('a product with art passes; a listed product that gained art or vanished fails',()=>{
 assert.deepEqual(checkCardArt([{id:'a',art:{file:'x.png'}}],[]),[]);
 assert.equal(checkCardArt([{id:'a',art:{file:'x.png'}}],['a']).length,1);
 assert.equal(checkCardArt([],['gone']).length,1);
 assert.deepEqual(checkCardArt([{id:'a'}],['a']),[]);
});
test('the catalogue passes with the seeded backlog',()=>{
 assert.deepEqual(checkCardArt(cardProducts,backlog),[]);
});
test('the backlog only shrinks: it has no duplicates, no new ids and is a subset of the seeded list',async()=>{
 assert.equal(new Set(backlog).size,backlog.length);
 assert.ok(backlog.length<=SEEDED_COUNT);
 const {createHash}=await import('node:crypto');
 // Every entry must belong to the seeded set; the seed is pinned by the hash of each seeded id so a new id cannot be slipped in.
 const seeded=new Set(SEED_HASHES);
 for(const id of backlog)assert.ok(seeded.has(createHash('sha256').update(id).digest('hex').slice(0,12)),`${id} is not in the seeded backlog: a new card cannot be added to it, give it card art instead`);
});
