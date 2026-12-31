// #1638: which words of an assistant answer are the user's own cards. Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ALSO_NOT_A_CARD,cardMentionIndex,rehypeCardMentions,splitCardMentions} from '../src/cardMentions.js';
import {cardProducts} from '../src/productCatalog.js';

const card=(id,bank,region,name,tail='1111')=>({id,bank,region,name,tail});
const GOLD=card('gold','Amex US','US','American Express Gold Card');
const PLAT_US=card('plat-us','Amex US','US','The Platinum Card'),PLAT_HK=card('plat-hk','Amex HK','HK','The Platinum Card','2222');
const RESERVE=card('csr','Chase','US','Chase Sapphire Reserve'),HYATT=card('hyatt','Chase','US','World of Hyatt Credit Card');
const found=(text,cards,options)=>splitCardMentions(text,cardMentionIndex(cards),options).filter(p=>p.ids).map(p=>[p.text,p.ids.join()]);

test('a held card is found by its catalogue name, aliases and short name, and the text is kept whole',()=>{
 for(const name of ['American Express Gold Card','American Express® Gold Card','Amex Gold','Amex Gold Card','American Express Gold','Amex 金卡','美国运通金卡','美國運通金卡'])
  assert.deepEqual(found(`Use ${name}, then stop.`,[GOLD]),[[name,'gold']],name);
 for(const name of ['The Platinum Card','the Platinum Card','The Platinum Card® from American Express','美国运通 白金卡','Amex Platinum','American Express Platinum Card','Amex 白金卡'])assert.deepEqual(found(`用 ${name} 付款。`,[PLAT_US]).map(m=>m[1]),['plat-us'],name);
 for(const name of ['Sapphire Reserve','Chase Sapphire Reserve','CSR'])assert.deepEqual(found(`推荐${name}：3x`,[RESERVE]),[[name,'csr']],name);
 const text='A Chase  Sapphire Reserve® and\nAmex Gold end.';
 assert.equal(splitCardMentions(text,cardMentionIndex([RESERVE,GOLD])).map(p=>p.text??p).join(''),text);
 assert.equal(found(text,[RESERVE,GOLD]).length,2);
});

test('the issuer before a card\'s name, and a name the user typed, do not stop the link',()=>{
 for(const [bank,name,text] of [['Chase','United Explorer Card','Chase United Explorer'],['Chase','Chase Sapphire Reserve','Chase CSR'],['Chase','Ink Business Preferred','Chase Ink Business Preferred']])
  assert.equal(found(`Use ${text} here`,[card('own',bank,'US',name)]).length,1,text);
 for(const name of ['Amex Platinum','Amex Gold','American Express Platinum','Amex Platinum Card','Amex 金卡'])assert.deepEqual(found(`Use ${name} here`,[card('own','Amex US','US',name)]),[[name,'own']],name);
 for(const text of ['Chase Sapphire Reserve','chase sapphire reserve'])assert.deepEqual(found(`Use ${text} here`,[card('own','Chase','US','chase sapphire reserve')]),[[text,'own']],text);
});

/** Every "issuer + name" form of every product from an issuer that is also a word before other cards' names. */
test('no catalogue card is lost when its issuer is written before its name',()=>{
 const lost=[];
 for(const p of cardProducts.filter(p=>/^(?:Citi|Chase|Capital One|Wells Fargo)/.test(p.bank))){
  const own=[card(p.id,p.bank,p.region,p.name)],issuer=/^(?:Citi|Chase|Capital One|Wells Fargo)/.exec(p.bank)[0];
  for(const name of [p.name,...p.aliases])if(!name.startsWith(issuer)&&found(`Use ${name} here`,own).length&&!found(`Use ${issuer} ${name} here`,own).length)lost.push(`${issuer} ${name}`);
 }
 assert.deepEqual(lost,[]);
});

test('a tier, an issuer or an everyday phrase alone is never a card',()=>{
 const cards=[GOLD,PLAT_US,PLAT_HK,card('it','Discover','US','Discover it Cash Back'),RESERVE,card('hkcard','Amex HK','HK','American Express Card'),card('green','Amex US','US','American Express Green Card')];
 for(const text of ['Gold earns 4x and Platinum 1x','白金卡和金卡','a gold card','the Platinum Card tier'.replace('Platinum Card','platinum'),'any American Express card','美国运通卡','you can discover it in the app','csr','Citigold','non-Amex Gold status','Discover it in the app','Citi Platinum Card','You need a Green Card to apply'])
  assert.deepEqual(found(text,cards),[],text);
});

test('a longer product that is not held is not the held card inside it',()=>{
 for(const text of ['Sapphire Reserve for Business','Chase Sapphire Reserve for Business','Sapphire Reserve 商业卡','Sapphire Reserve 商務卡','Sapphire Reserve (Business)','Sapphire Reserve（商务）','Sapphire Reserve business card'])assert.deepEqual(found(`Compare ${text} first`,[RESERVE]),[],text);
 for(const text of ['Amex Gold Business Card','Amex Business Gold','Delta SkyMiles Gold','Amex Gold Corporate','American Express Gold Rewards Card','Delta Amex Gold','Hilton Amex Gold'])assert.deepEqual(found(`Compare ${text} first`,[GOLD]),[],text);
 for(const text of ['Schwab Platinum','Morgan Stanley Platinum Card','Amex Business Platinum','American Express Platinum Card for Schwab'])assert.deepEqual(found(`Compare ${text} first`,[PLAT_US]),[],text);
});

test('"for business meals" after a name does not make it a business card',()=>{
 assert.deepEqual(found('Use Chase Sapphire Reserve for business meals',[RESERVE]),[['Chase Sapphire Reserve','csr']]);
 assert.deepEqual(found('Use Sapphire Reserve for business meals',[RESERVE]),[['Sapphire Reserve','csr']]);
 for(const text of ['用 Sapphire Reserve 商务舱机票','Sapphire Reserve 商务出差很合适','Sapphire Reserve 公司报销','Sapphire Reserve Business class'])assert.equal(found(text,[RESERVE]).length,1,text);
});

test('one name for several held cards carries them all; a market in brackets picks one',()=>{
 const both=[PLAT_US,PLAT_HK];
 assert.deepEqual(found('Amex Platinum works',both),[['Amex Platinum','plat-us,plat-hk']]);
 for(const [market,id] of [['(HK)','plat-hk'],['（香港）','plat-hk'],['(US)','plat-us'],['(Amex HK)','plat-hk'],['（美国，尾号 1111）','plat-us']])assert.deepEqual(found('The Platinum Card '+market,both).map(m=>m[1]),[id],market);
 assert.deepEqual(found('The Platinum Card (HK)',[PLAT_US]),[],'a market the user holds no such card in');
 for(const note of ['(used for flights)','(can earn 5x)','(US$895 a year)','(cashback)'])assert.deepEqual(found('The Platinum Card '+note,both).map(m=>m[1]),['plat-us,plat-hk'],note);
});

test('a programme or lounge that shares a card\'s name needs the word card after it',()=>{
 const cards=[HYATT,card('ihg','Chase','US','IHG One Rewards Credit Card'),card('club','Chase','US','United Club Card'),card('aero','Chase','US','Air Canada Aeroplan Card')];
 for(const text of ['Transfer to World of Hyatt at 1:1','转到 World of Hyatt','IHG One Rewards points','United Club lounge','Air Canada Aeroplan'])assert.deepEqual(found(text,cards),[],text);
 for(const text of ['World of Hyatt Card','World of Hyatt Credit Card','World of Hyatt 卡','World of Hyatt 信用卡'])assert.deepEqual(found('Use '+text+' here',cards),[[text,'hyatt']],text);
});

test('no programme or partner on record is taken for a card, whatever the wallet holds',()=>{
 const every=cardMentionIndex(cardProducts.map(p=>({id:p.id,bank:p.bank,region:p.region,name:p.name,productId:p.id})));
 const file=JSON.parse(readFileSync(new URL('../src/data/knowledge/entities.json',import.meta.url)));
 const entities=Array.isArray(file)?file:file.entities??Object.values(file).find(Array.isArray);
 assert.ok(entities.length>50);
 for(const e of entities)for(const name of [e.name,...(e.aliases||[])])assert.deepEqual(splitCardMentions(name,every).filter(p=>p.ids),[],`${name}: add it to ALSO_NOT_A_CARD`);
 for(const name of ALSO_NOT_A_CARD)assert.deepEqual(splitCardMentions(name.replace(/\b[a-z]/g,c=>c.toUpperCase()),every).filter(p=>p.ids),[],name);
});

test('a wallet with no cards, or a card with no name of its own, links nothing',()=>{
 assert.equal(cardMentionIndex([]),null);
 assert.deepEqual(splitCardMentions('Amex Gold',null),['Amex Gold']);
 assert.deepEqual(found('a credit card, CREDIT CARD',[card('x','Chase','US','CREDIT CARD')]),[]);
 for(const name of ['Synthetic Travel Card','小明的渣打卡'])assert.deepEqual(found(name+' here',[card('own','Chase','US',name)]),[[name,'own']],'a name the user gave');
 for(const name of ['日常消费','Ultimate Rewards®','Chase Ultimate Rewards','Amex Membership Rewards','Chase Travel','Travel Card','我的信用卡'])assert.deepEqual(found('Points post to '+name+' monthly',[card('own','Chase','US',name)]),[],name+' is ordinary words');
 assert.deepEqual(found('Use easy Credit Card.',[card('easy','HSBC HK','HK','easy Credit Card')]),[['easy Credit Card','easy']],'a product written in small letters');
 assert.deepEqual(found('It is an easy credit card to get',[card('easy','HSBC HK','HK','easy Credit Card')]),[]);
 const shown=card('green','Amex US','US','Green Card');
 assert.deepEqual(found('Your Green Card earns 3x; a green card or Citi Green Card does not',[shown]),[['Green Card','green']],'the name the wallet shows');
});

const text=value=>({type:'text',value}),el=(tagName,...children)=>({type:'element',tagName,properties:{},children});
const linked=node=>(node.properties?.dataCardIds?[node.children[0].value]:[]).concat(...(node.children||[]).map(linked));
test('links and code are left alone; bold, lists and table cells are not',()=>{
 const tree={type:'root',children:[el('p',el('a',text('Amex Gold')),el('code',text('Amex Gold')),el('strong',text('Amex Gold'))),el('pre',el('code',text('Amex Gold'))),el('table',el('td',text('CSR')))]};
 rehypeCardMentions({index:cardMentionIndex([GOLD,RESERVE])})(tree);
 assert.deepEqual(linked(tree),['Amex Gold','CSR']);
});

test('while an answer grows, a linked name never changes its mind',()=>{
 const cards=[GOLD,RESERVE,PLAT_US,PLAT_HK,card('cf','Chase','US','Chase Freedom')],index=cardMentionIndex(cards);
 const text='Use Amex Gold, then Sapphire Reserve for Business. Amex Gold Business is new; Chase Freedom Unlimited too. The Platinum Card (HK) is for lounges and Amex Platinum works in both of the places you go to most.';
 const at=(value,growing)=>{let from=0;return splitCardMentions(value,index,{growing}).flatMap(p=>{const start=from;from+=(p.text??p).length;return p.ids?[start+':'+p.text+':'+p.ids]:[];});};
 const final=at(text,false);assert.deepEqual(final.map(x=>x.split(':').slice(1).join()),['Amex Gold,gold','The Platinum Card,plat-hk','Amex Platinum,plat-us,plat-hk']);
 for(let n=1;n<=text.length;n++)for(const mention of at(text.slice(0,n),true))assert.ok(final.includes(mention),`after ${n} characters: ${mention}`);
 assert.deepEqual(at('Use Amex Gold, then',true).length,1,'punctuation settles a name at once');
});

test('only the last text of a growing answer waits',()=>{
 const index=cardMentionIndex([GOLD,RESERVE]),run=(growing,...children)=>{const tree={type:'root',children};rehypeCardMentions({index,growing})(tree);return linked(tree);};
 const parts=()=>[el('p',el('strong',text('Amex Gold')),text(' or ')),text('\n'),el('p',el('strong',text('Sapphire Reserve')))];
 assert.deepEqual(run(true,...parts()),['Amex Gold']);
 assert.deepEqual(run(false,...parts()),['Amex Gold','Sapphire Reserve']);
});

test('a long answer is split fast enough to run on every streamed piece',()=>{
 const index=cardMentionIndex([GOLD,RESERVE,HYATT]),long='You could use the Amex Gold for dining and transfer points to World of Hyatt. '.repeat(50);
 splitCardMentions(long,index);const at=performance.now();for(let i=0;i<5;i++)splitCardMentions(long,index);
 assert.ok((performance.now()-at)/5<60,`${(performance.now()-at)/5} ms for ${long.length} characters`);
});
