import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCardProduct,cardProducts,productCore} from '../src/productCatalog.js';

// #800: a card's product is recognised whether or not its name carries the issuer (all names here are public catalogue names).
const PREFIX={'Capital One':'Capital One','Discover':'Discover','U.S. Bank':'U.S. Bank','Wells Fargo':'Wells Fargo','Bilt':'Bilt','Chase':'Chase','Citi US':'Citi','BOA':'Bank of America','Amex US':'American Express','Barclays':'Barclays','HSBC US':'HSBC'};
const LEAD={'Capital One':/^capital one\s+/i,'Discover':/^discover\s+/i,'U.S. Bank':/^u\.s\. bank\s+/i,'Wells Fargo':/^wells fargo\s+/i,'Bilt':/^bilt\s+/i,'Chase':/^chase\s+/i,'Citi US':/^citi\s*\/?\s*/i,'BOA':/^bank of america\s+/i,'Amex US':/^american express\s+/i,'Barclays':/^barclays\s+/i,'HSBC US':/^hsbc\s+/i};
const match=(bank,name,extra={})=>matchCardProduct({bank,region:'US',name,...extra});

test('every US product of the known issuers matches with its issuer present, prefixed or removed',()=>{
 const products=cardProducts.filter(p=>p.region==='US'&&PREFIX[p.bank]);
 assert.deepEqual([...new Set(products.map(p=>p.bank))].sort(),Object.keys(PREFIX).sort(),'every issuer has products');
 let matched=0;
 for(const p of products){
  const bare=p.name.replace(LEAD[p.bank],'');
  for(const name of [p.name,PREFIX[p.bank]+' '+bare,bare]){
   const m=match(p.bank,name),core=productCore(name,p.bank);
   // Kept rule: one word that other products of the bank also contain ("Platinum", "Savor") is never picked on its own.
   const shared=/^[a-z0-9]+$/.test(core)&&products.some(o=>o.bank===p.bank&&o!==p&&[o.name,...o.aliases].some(a=>productCore(a,p.bank).includes(core)));
   if(shared&&m.status!=='matched'){assert.equal(m.status,'unknown',name);assert.ok(m.candidates.includes(p.id),`${p.id}: ${name}`);continue;}
   assert.equal(m.status,'matched',`${p.id}: ${name}`);assert.equal(m.product.id,p.id,`${p.id}: ${name}`);matched++;
  }
 }
 assert.ok(matched>=products.length*3-12,`only ${matched} names matched`);
});
test('named examples from the issue now match',()=>{
 for(const [bank,name,id] of [['Capital One','Capital One Venture X Rewards Credit Card','capital-one-us-venture-x-rewards-credit-card'],
  ['Capital One','Capital One Quicksilver Rewards Credit Card','capital-one-us-quicksilver-rewards-credit-card'],
  ['Capital One',"Capital One BJ's One+ Mastercard",'capital-one-us-bj-s-one-plus-mastercard'],
  ['BOA','Bank of America Royal ONE Visa Signature'],['Chase','Chase United Quest'],['Chase','Chase IHG Premier'],
  ['Citi US','Strata Premier Card'],['Citi US','Double Cash Card'],['U.S. Bank','Altitude Go Visa Signature Card'],['Wells Fargo','Autograph Card'],['Bilt','Obsidian Card']]){
  const m=match(bank,name);assert.equal(m.status,'matched',name);if(id)assert.equal(m.product.id,id,name);
 }
});
test('tiers, business and personal cards, and a bare issuer still do not meet',()=>{
 assert.notEqual(match('Capital One','Capital One Venture X Rewards Credit Card').product.id,match('Capital One','Capital One Venture X Business Card').product.id);
 assert.equal(match('Capital One','Capital One Venture X Business Card').product.id,'capital-one-us-venture-x-business-card');
 assert.notEqual(match('Amex US','American Express Business Gold Card').product.id,match('Amex US','American Express Business Platinum Card').product.id);
 for(const n of ['American Express Gold Card','Gold Card']){const m=match('Amex US',n);assert.ok(m.status!=='matched'||m.product.id==='amex-us-us-american-express-gold-card',n);}
 assert.equal(match('Amex US','American Express Platinum').status,'unknown','a tier word alone');
 for(const [bank,n] of [['Discover','Discover'],['Discover','Discover Card'],['Chase','Chase Card'],['Capital One','Capital One'],['U.S. Bank','US Bank Card'],['Bilt','Bilt Card']])assert.equal(match(bank,n).status,'unknown',n);
 assert.equal(match('Discover','Discover it Card').product.id,'discover-us-discover-it-cash-back-credit-card','its own alias, as before');
 assert.equal(match('Discover','Discover it Miles').product.id,'discover-us-discover-it-miles-credit-card');
});
test('the issuer words are set aside only for that bank, and a generic-issuer card is unchanged',()=>{
 assert.equal(productCore('Discover it Card','Discover'),'discoverit','too little is left without the bank name');
 assert.equal(productCore('Discover it Miles Card','Discover'),'itmiles');
 assert.equal(productCore('Chase Freedom','Citi US'),'chasefreedom');
 assert.equal(productCore('Chase Freedom','Chase'),'freedom');
 assert.equal(productCore('Chase Freedom'),'chasefreedom');
 const generic=match('Synthetic Federal Credit Union','Capital One Venture X Rewards Credit Card',{genericBank:true});
 assert.equal(generic.status,'unknown');assert.deepEqual(generic.candidates,[]);
});
