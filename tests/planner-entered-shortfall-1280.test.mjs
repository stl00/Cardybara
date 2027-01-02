// #1280: plan_flight, plan_stay and plan_trip work out the shortfall from a balance the user typed into the wallet when
// no points are stated. Synthetic wallet and amounts only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runWalletTool,stayRows} from '../src/walletAgent.js';
import {runToolForAgent} from '../src/toolContract.js';
import {READ} from '../src/toolRegistry.js';

const cards=JSON.parse(readFileSync(new URL('./fixtures/wallet-products.json',import.meta.url))).cards.map((c,i)=>({...c,id:'synthetic-'+i}));
const id=name=>cards.find(c=>c.name===name).id;
const MR='programme.amex-membership-rewards-us',UR='programme.chase-ultimate-rewards';
const shared=(amount,enteredAt='2026-11-01')=>({programmeId:MR,card:null,amount,enteredAt});
const perCard=(name,amount,enteredAt='2026-11-02')=>({programmeId:UR,card:id(name),amount,enteredAt});
const run=(name,args,balances,list=cards)=>runWalletTool({id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}},{cards:list,events:[],day:'2026-11-16',balances});
const rowsOf=(r,programme)=>r.transfers.programmes.filter(g=>g.programme===programme).flatMap(g=>g.partners);
const DELTA={airline:'Delta',milesNeeded:80000};

test('plan_flight: the shortfall comes from the entered shared pool, with basis entered and its date',()=>{
 const r=run('plan_flight',DELTA,[shared(50000)]);
 const row=rowsOf(r,'Membership Rewards').find(p=>p.toReachMiles?.status==='computed');
 assert.ok(row,'the synthetic wallet reaches Delta from Membership Rewards');
 assert.equal(row.shortfall.basis,'entered');
 assert.deepEqual(row.shortfall.entries,[{scope:'shared pool',enteredPoints:50000,enteredOn:'2026-11-01',pointsShort:row.toReachMiles.spend-50000,enough:false}]);
 assert.deepEqual(r.transfers.enteredBalances.map(b=>[b.programme,b.points,b.source,b.enteredOn]),[['Membership Rewards',50000,'manual','2026-11-01']]);
 assert.match(r.transfers.enteredBalancesNote,/not bank readings/);
 assert.equal(r.transfers.enteredBalances.length,1,'the shared pool is counted once');
});

test('plan_flight: a balance that covers the price is enough, with nothing short',()=>{
 const row=rowsOf(run('plan_flight',DELTA,[shared(9e8)]),'Membership Rewards').find(p=>p.toReachMiles?.status==='computed');
 assert.equal(row.shortfall.entries[0].pointsShort,0);assert.equal(row.shortfall.entries[0].enough,true);
});

test('a stated number of points wins over the entered balance, in all three planners',()=>{
 const f=run('plan_flight',{...DELTA,points:10000},[shared(50000)]),row=rowsOf(f,'Membership Rewards').find(p=>p.toReachMiles?.status==='computed');
 assert.equal(row.shortfall.statedPoints,10000);assert.equal(row.shortfall.basis,undefined);assert.equal(row.shortfall.entries,undefined);
 const s=run('plan_stay',{programme:'Marriott',nights:2,pointsPerNight:20000,points:10000},[shared(50000)]);
 for(const p of rowsOf(s,'Membership Rewards'))if(p.stay.shortfall){assert.equal(p.stay.shortfall.statedPoints,10000);assert.equal(p.stay.shortfall.entries,undefined);}
 const t=run('plan_trip',{...DELTA,programme:'Marriott',nights:2,pointsPerNight:20000,points:10000},[shared(50000)]);
 const b=t.budget.rows.find(x=>x.status==='computed');assert.equal(b.shortfall.statedPoints,10000);assert.equal(b.shortfall.entries,undefined);
});

test('plan_stay: the hotel shortfall comes from the entered balance',()=>{
 const r=run('plan_stay',{programme:'Marriott',nights:2,pointsPerNight:20000},[shared(50000)]);
 const row=rowsOf(r,'Membership Rewards').find(p=>p.stay.status==='computed');
 assert.ok(row);
 assert.equal(row.stay.shortfall.basis,'entered');
 assert.equal(row.stay.shortfall.entries[0].pointsShort,Math.max(row.stay.spend-50000,0));
 assert.equal(row.stay.shortfall.entries[0].enteredOn,'2026-11-01');
 assert.equal(r.transfers.enteredBalances[0].points,50000);
});

test('plan_trip: the budget shortfall is the trip total against the entered balance, per programme',()=>{
 const t=run('plan_trip',{...DELTA,programme:'Marriott',nights:2,pointsPerNight:20000},[shared(50000)]);
 const row=t.budget.rows.find(x=>x.status==='computed'&&x.programme==='Membership Rewards');
 assert.ok(row);
 assert.equal(row.shortfall.basis,'entered');
 assert.equal(row.shortfall.entries[0].pointsShort,row.totalPoints-50000);
 assert.equal(t.budget.rows.filter(x=>x.shortfall).length,1,'only the programme holding the balance has a shortfall; nothing is added across programmes');
});

test('a balance of an unrelated programme is not used',()=>{
 const r=run('plan_flight',DELTA,[perCard('Sapphire Reserve',30000)]);
 assert.equal(r.transfers.enteredBalances,undefined);
 for(const p of r.transfers.programmes.flatMap(g=>g.partners))assert.equal(p.shortfall,undefined);
});

test('per-card balances stay apart: each card gets its own entry and a card that does not reach the row gets none',()=>{
 // The synthetic rate data publishes no Ultimate Rewards ratio, so the per-card rule is checked on a synthetic group.
 const terms={rate:'published',ratio:{from:1,to:1},minimumPoints:1000,incrementPoints:1000,maximumPoints:null,fees:[],sourceIds:[]};
 const group={programme:'Ultimate Rewards',region:'US',cards:[],partners:[{partner:'Synthetic Hotel',...terms,cards:[{name:'Sapphire Reserve',region:'US'},{name:'Freedom Unlimited',region:'US'}]},{partner:'Synthetic Other',...terms,cards:[{name:'Sapphire Reserve',region:'US'}]}]};
 const entered=()=>[{programme:'Ultimate Rewards',region:'US',cardName:'Sapphire Reserve',points:30000,source:'manual',enteredOn:'2026-11-02'},{programme:'Ultimate Rewards',region:'US',cardName:'Freedom Unlimited',points:5000,source:'manual',enteredOn:'2026-11-03'}];
 const [g]=stayRows([group],{nights:2,pointsPerNight:20000,points:null,entered});
 const [both,one]=g.partners.map(p=>p.stay.shortfall.entries);
 assert.deepEqual(both.map(e=>[e.cardName,e.enteredPoints,e.pointsShort]),[['Sapphire Reserve',30000,10000],['Freedom Unlimited',5000,35000]],'never added together');
 assert.deepEqual(one.map(e=>e.cardName),['Sapphire Reserve']);
 const stated=stayRows([group],{nights:2,pointsPerNight:20000,points:1000,entered})[0].partners[0].stay.shortfall;
 assert.equal(stated.statedPoints,1000);assert.equal(stated.entries,undefined);
});

test('a balance of a card that is not held is not used',()=>{
 const r=run('plan_flight',DELTA,[{programmeId:MR,card:'not-a-held-card',amount:5000,enteredAt:'2026-11-01'}]);
 assert.equal(r.transfers.enteredBalances,undefined);
});

test('no typed balances: the planners return what they did before',()=>{
 for(const balances of [undefined,[]]){
  const f=run('plan_flight',DELTA,balances),s=run('plan_stay',{programme:'Marriott',nights:2,pointsPerNight:20000},balances),t=run('plan_trip',{...DELTA,programme:'Marriott',nights:2,pointsPerNight:20000},balances);
  for(const r of [f,s,t]){const text=JSON.stringify(r);assert.ok(!/entered/i.test(text.replace(/enteredBalancesNote/g,'')),'no entered field');}
  assert.ok(f.transfers.programmes.flatMap(g=>g.partners).every(p=>p.shortfall===undefined));
  assert.ok(t.budget.rows.every(x=>x.shortfall===undefined));
 }
});

test('an outside agent (MCP) never receives the typed balance or a shortfall worked out from it',()=>{
 const context={cards,events:[],day:'2026-11-16',language:'en-US',balances:[shared(73519)]};
 const calls=[['plan_flight',DELTA],['plan_stay',{programme:'Marriott',nights:2,pointsPerNight:20000}],['plan_trip',{...DELTA,programme:'Marriott',nights:2,pointsPerNight:20000}]];
 for(const [name,args] of calls){
  const inside=JSON.stringify(run(name,args,context.balances));
  assert.ok(inside.includes('73519'),name+' does use it inside the wallet');
  const text=JSON.stringify(runToolForAgent({name,args},context,{scopes:[READ]}));
  assert.ok(!text.includes('73519')&&!text.includes('enteredOn')&&!text.includes('entered'),name+' sends nothing of it');
 }
});
