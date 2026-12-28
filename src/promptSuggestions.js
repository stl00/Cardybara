// The questions an empty chat offers (#1546), computed on the device from the cards in the wallet: no model call, nothing sent
// until one is tapped. Each is offered only when a rule on record can answer it. Bills are left out on purpose: the assistant
// has no tool that reads them, so such a question would only disappoint.
import {profileForCard} from './benefitRules.js';
import {creditTasks} from './personalBenefits.js';
import {creditView} from './creditView.js';
import {transferOptions} from './transferRoutes.js';
import {queryKnowledge} from './knowledge.js';
import {ruleField} from './i18n-core.js';

const MARKETS={USD:'us',HKD:'hk',CAD:'ca'};
const L={
 'zh-CN':{
  credit:(card,title,n)=>`${card} 的「${title}」${n===0?'今天到期':n===1?'明天到期':`还有 ${n} 天到期`}，怎么用？`,
  buy:{dining:{us:'在美国餐厅吃饭花 100 美元，刷哪张卡？',hk:'在香港餐厅吃饭花 800 港币，刷哪张卡？',ca:'在加拿大餐厅吃饭花 100 加元，刷哪张卡？'},supermarket:{us:'在美国超市买菜花 150 美元，刷哪张卡？',hk:'在香港超市买菜花 500 港币，刷哪张卡？',ca:'在加拿大超市买菜花 150 加元，刷哪张卡？'},flight:{us:'订一张 500 美元的机票，刷哪张卡？',hk:'订一张 4,000 港币的机票，刷哪张卡？',ca:'订一张 600 加元的机票，刷哪张卡？'}},
  transfer:(card,partner)=>`把 ${card} 的 50,000 积分转到 ${partner}，能换多少？`,lounge:()=>'我的卡能进哪些机场贵宾室？',rental:card=>`用 ${card} 租车有保险吗？`,hotel:()=>'我有哪些酒店福利和会籍？',fee:()=>'出国消费，我的哪些卡没有外币手续费？',perks:card=>`${card} 有哪些福利值得用起来？`,
  none:'先添加一张卡，我就能按你的卡回答'},
 'zh-TW':{
  credit:(card,title,n)=>`${card} 的「${title}」${n===0?'今天到期':n===1?'明天到期':`還有 ${n} 天到期`}，怎麼用？`,
  buy:{dining:{us:'在美國餐廳吃飯花 100 美元，刷哪張卡？',hk:'在香港餐廳吃飯花 800 港幣，刷哪張卡？',ca:'在加拿大餐廳吃飯花 100 加元，刷哪張卡？'},supermarket:{us:'在美國超市買菜花 150 美元，刷哪張卡？',hk:'在香港超市買菜花 500 港幣，刷哪張卡？',ca:'在加拿大超市買菜花 150 加元，刷哪張卡？'},flight:{us:'訂一張 500 美元的機票，刷哪張卡？',hk:'訂一張 4,000 港幣的機票，刷哪張卡？',ca:'訂一張 600 加元的機票，刷哪張卡？'}},
  transfer:(card,partner)=>`把 ${card} 的 50,000 積分轉到 ${partner}，能換多少？`,lounge:()=>'我的卡能進哪些機場貴賓室？',rental:card=>`用 ${card} 租車有保險嗎？`,hotel:()=>'我有哪些飯店福利和會籍？',fee:()=>'出國消費，我的哪些卡沒有外幣手續費？',perks:card=>`${card} 有哪些福利值得用起來？`,
  none:'先新增一張卡，我就能按你的卡回答'},
 'en-US':{
  credit:(card,title,n)=>`How do I use the ${unpriced(title)} on my ${plain(card)}? It ends ${n===0?'today':n===1?'tomorrow':`in ${n} days`}.`,
  buy:{dining:{us:'Which card for a $100 dinner in the US?',hk:'Which card for an HK$800 dinner in Hong Kong?',ca:'Which card for a CA$100 dinner in Canada?'},supermarket:{us:'Which card for $150 of groceries at a US supermarket?',hk:'Which card for HK$500 of groceries at a Hong Kong supermarket?',ca:'Which card for CA$150 of groceries at a Canadian supermarket?'},flight:{us:'Which card for a $500 flight?',hk:'Which card for an HK$4,000 flight?',ca:'Which card for a CA$600 flight?'}},
  transfer:(card,partner)=>`How much ${partner} would 50,000 points from my ${plain(card)} get me?`,lounge:()=>'Which airport lounges can my cards get me into?',rental:card=>`Does my ${plain(card)} cover a rental car?`,hotel:()=>'What hotel benefits and memberships do I have?',fee:()=>'Which of my cards have no foreign transaction fee?',perks:card=>`Which ${plain(card)} benefits are worth using?`,
  none:'Add a card first, and I can answer for your wallet'},
};
const COUNT=3;
const feeKnown=(ids,day)=>queryKnowledge({kind:'fee',asOf:day}).rules.some(r=>r.terms.period==='foreign-transaction'&&r.productIds.some(id=>ids.includes(id)));
const plain=name=>name.replace(/^The /,'');// 'my The Platinum Card' reads wrong in English
// English titles open with the year's total ('$120 Dining Credit'), which would read as what ends on this month's date.
const unpriced=title=>title.replace(/^(?:Two )?\$[\d,]+ /,'');
// Partners people ask about by name, and only at a rate the rules state for that card.
const PARTNERS=/Hyatt|KrisFlyer|Flying Blue|Aeroplan|Avios|Asia Miles|Virgin Atlantic|Hilton|Marriott/i;
/** [{key, kind, text}]: a credit about to end first, then which card to use, then what else these cards can answer, changing by day. */
export function promptSuggestions({cards=[],events=[],day,language='zh-CN'}){
 const s=L[language]||L['zh-CN'],row=(kind,text)=>({key:kind,kind,text});
 // With no card there is nothing the assistant can look up, so the one row leads to adding a card instead of asking.
 if(!cards.length)return [row('add',s.none)];
 const turn=Math.floor(Date.parse(day+'T00:00:00Z')/86400000),at=list=>list[turn%list.length],out=[];
 // The US and Hong Kong Platinum share a name: a question cannot say which one it means, so it names neither.
 const clear=card=>!cards.some(c=>c.currency!==card.currency&&plain(c.name)===plain(card.name)),byId=id=>cards.find(c=>c.id===id);
 const known=cards.map(card=>({card,profile:profileForCard(card)})).filter(x=>x.profile&&x.profile.coverage!=='variant-unconfirmed');
 const benefits=x=>x.profile.benefits.filter(b=>!b.applicability&&(!b.validFrom||b.validFrom<=day)&&(!b.validThrough||b.validThrough>=day));
 // Soonest first; of those ending together, the one with the longest cycle, which comes back last.
 const ending=creditView(creditTasks(cards,day),events,day).ending.filter(e=>clear(byId(e.task.cardId))).sort((a,b)=>a.days-b.days||a.task.period.start.localeCompare(b.task.period.start))[0];
 if(ending)out.push(row('credit',s.credit(byId(ending.task.cardId).name,ruleField(ending.task.title,ending.task,'title',language),ending.days)));
 // Which card only makes sense with a choice, in a market the cards are from.
 const markets=known.map(x=>MARKETS[x.card.currency]).filter(Boolean),market=markets.find((m,i)=>markets.indexOf(m)!==i);
 if(market)out.push(row('buy',s.buy[at(['dining','supermarket','flight'])][market]));
 const transfer=known.filter(x=>clear(x.card)).flatMap(({card})=>transferOptions([card],{},{held:cards}).programmes.flatMap(g=>g.partners.filter(p=>p.rate==='published'&&PARTNERS.test(p.partner)&&!p.cards[0].through).map(p=>({card,partner:p.partner})))),
 rental=known.filter(x=>clear(x.card)&&benefits(x).some(b=>b.coverage?.type==='rental-car')),has=test=>known.some(x=>benefits(x).some(test));
 const rest=[
  transfer.length&&row('transfer',s.transfer(at(transfer).card.name,at(transfer).partner)),
  has(b=>b.category==='lounge')&&row('lounge',s.lounge()),
  rental.length&&row('rental',s.rental(at(rental).card.name)),
  has(b=>b.category==='hotel-service'||(b.scenarioIds||[]).includes('hotel-stay'))&&row('hotel',s.hotel()),
  known.length>1&&feeKnown(known.map(x=>x.profile.productId),day)&&row('fee',s.fee()),
 ].filter(Boolean);
 for(let i=0;i<rest.length&&out.length<COUNT;i++)out.push(rest[(turn+i)%rest.length]);
 const perks=known.filter(x=>clear(x.card)&&benefits(x).length);
 if(out.length<COUNT&&perks.length)out.push(row('perks',s.perks(at(perks).card.name)));
 return out;
}
