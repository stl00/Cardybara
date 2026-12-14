import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCardProduct,cardProducts} from '../src/productCatalog.js';

// #837: a Plaid name that adds a network or tier phrase ("Visa Signature", "World Elite Mastercard") still finds its product.
// All names here are public catalogue names or synthetic variants of them.
const match=(bank,name,extra={})=>matchCardProduct({bank,region:'US',name,...extra});

test('Plaid names with a network or tier suffix match their product',()=>{
 for(const [bank,name,id] of [
  ['Capital One','Capital One Venture Rewards Visa Signature','capital-one-us-venture-rewards-credit-card'],
  ['Capital One','Quicksilver Rewards Mastercard','capital-one-us-quicksilver-rewards-credit-card'],
  ['Capital One','SavorOne Rewards World Elite Mastercard','capital-one-us-savorone-rewards-credit-card'],
  ['Wells Fargo','WELLS FARGO ACTIVE CASH VISA SIGNATURE CARD','wells-fargo-us-active-cash-card'],
  ['Wells Fargo','Wells Fargo Autograph Visa Card','wells-fargo-us-autograph-card'],
  ['Chase','United Explorer Visa Signature','chase-us-united-explorer-card'],
  ['Citi US','Citi Custom Cash Mastercard','citi-us-citi-custom-cash-card']]){
  const m=match(bank,name);assert.equal(m.status,'matched',name);assert.equal(m.product.id,id,name);
 }
});

// Catalogue names whose core after the network step is a tier word that other products of the bank also contain, or too
// short to name anything: these stay unresolved rather than being picked.
const UNRESOLVED=new Set(['amex-us-us-american-express-gold-card','amex-us-us-the-platinum-card','capital-one-us-platinum-credit-card','us-bank-us-secured-visa-card','us-bank-us-h-d-visa-signature-card',
 // #906: "Citi Premier" plus a network leaves the tier word "premier", which Citi Strata Premier also contains.
 'citi-us-citi-premier-card']);
test('every US catalogue name with a network suffix appended still matches its own product',()=>{
 const us=cardProducts.filter(p=>p.region==='US');let matched=0;const left=new Set();
 for(const p of us)for(const suffix of [' Visa Signature',' World Elite Mastercard']){
  const m=match(p.bank,p.name+suffix);
  if(m.status==='matched'){assert.equal(m.product.id,p.id,p.name+suffix);matched++;continue;}
  assert.equal(m.status,'unknown',p.name+suffix);left.add(p.id);
  assert.ok(m.candidates.length!==1,`${p.name+suffix}: one candidate would be a match`);
 }
 assert.deepEqual([...left].sort(),[...UNRESOLVED].sort(),'unresolved names are the listed ones');
 assert.ok(matched>=us.length*2-UNRESOLVED.size*2,`only ${matched} names matched`);
});

test('names that differ by a product word still do not meet, and a network alone stays unknown',()=>{
 for(const [bank,a,b] of [['Wells Fargo','Choice Privileges','Choice Privileges Select'],['Capital One','Venture','VentureOne'],['Wells Fargo','Autograph','Autograph Journey'],['Capital One','Quicksilver','QuicksilverOne']]){
  const x=match(bank,`${a} Visa Signature`),y=match(bank,`${b} World Elite Mastercard`);
  assert.equal(x.status,'matched',a);assert.equal(y.status,'matched',b);assert.notEqual(x.product.id,y.product.id,`${a} / ${b}`);
 }
 for(const bank of ['Capital One','Chase','Wells Fargo','Citi US','U.S. Bank'])for(const name of ['Visa Signature','Mastercard','Visa','World Elite Mastercard','Visa Signature Card'])assert.equal(match(bank,name).status,'unknown',`${bank}: ${name}`);
 const tier=match('Capital One','Platinum Mastercard');assert.equal(tier.status,'unknown','a tier word left alone is not picked');assert.ok(tier.candidates.length>1);
});

test('a name that matched before keeps its product, and a generic-issuer card is unchanged',()=>{
 for(const p of cardProducts)for(const a of [p.name,...p.aliases]){const m=matchCardProduct({bank:p.bank,region:p.region,name:a});if(m.status==='matched')assert.equal(m.product.id,p.id,a);}
 const generic=matchCardProduct({bank:'Some Credit Union',region:'US',genericBank:true,name:'Quicksilver Rewards Mastercard'});
 assert.equal(generic.status,'unknown');assert.deepEqual(generic.candidates,[]);
});
