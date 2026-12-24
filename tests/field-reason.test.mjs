// One answer for why a field is shown or missing (#1339). All cards and values are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fieldReason,REASON_FIELDS} from '../src/fieldReason.js';
import {paymentItem} from '../src/paymentStates.js';

const asOf='2026-11-10';
const products=[{id:'p-off',bank:'Citi US',region:'US',name:'Synthetic Retail Card',aliases:[],accountSite:{host:'retail.example.test'}}];
const opts={products};
const base={id:'c1',region:'US',name:'Synthetic Card',tail:'0000',currency:'USD'};
const reason=(card,field,o=opts)=>fieldReason(card,field,o).reason;
const all=(card,o=opts)=>Object.fromEntries(REASON_FIELDS.map(f=>[f,reason(card,f,o)]));

test('a value carries its source and read date',()=>{
 const bank={...base,bank:'Chase',statement:50,fieldDates:{statement:'2026-11-08T10:00:00Z'},fieldSources:{statement:{method:'rules-evidence-validated'}}};
 assert.deepEqual(fieldReason(bank,'statement',opts),{reason:'value',source:'bank',readAt:'2026-11-08T10:00:00Z'});
 const plaid={...base,bank:'Chase',balance:5,fieldDates:{balance:'2026-11-09T10:00:00Z'},fieldSources:{balance:{method:'plaid'}}};
 assert.deepEqual(fieldReason(plaid,'balance',opts),{reason:'value',source:'plaid',readAt:'2026-11-09T10:00:00Z'});
 const hand={...base,bank:'Capital One',minimum:25,manualBill:{minimum:'2026-11-07T00:00:00.000Z'}};
 assert.deepEqual(fieldReason(hand,'minimum',opts),{reason:'value',source:'entered',readAt:'2026-11-07T00:00:00.000Z'});
 assert.equal(fieldReason({...base,bank:'Chase',due:'2026-11-25',fieldDates:{due:'2026-11-08T10:00:00Z'}},'due',opts).reason,'value');
 assert.equal(fieldReason({...base,bank:'Chase',autopay:'off'},'autopay',opts).reason,'value');
});

test('the bank\'s current no-payment statement covers statement, minimum and due, not balance',()=>{
 const card={...base,bank:'Chase',balance:5,due:'2026-10-01',paymentStatus:'No payment due',fieldDates:{paymentStatus:'2026-11-09T10:00:00Z',due:'2026-10-01T10:00:00Z',balance:'2026-11-09T10:00:00Z'}};
 assert.deepEqual(['statement','minimum','due'].map(f=>reason(card,f)),['bank_says_none','bank_says_none','bank_says_none']);
 assert.equal(reason(card,'balance'),'value');
});

test('a manual-only issuer is not_automatic everywhere',()=>{
 assert.deepEqual(Object.values(all({...base,bank:'Capital One'})),Array(5).fill('not_automatic'));
});
test('an off-site Citi product is not_automatic',()=>{
 assert.equal(reason({...base,bank:'Citi US',name:'Synthetic Retail Card'},'due'),'not_automatic');
 assert.equal(reason({...base,bank:'Citi US',name:'Unrecognised Name'},'due'),'not_read_yet');
});
test('a bank outside this build\'s scope is not_automatic',()=>{
 const scope=['Chase'];
 assert.equal(reason({...base,bank:'BOA'},'due',{...opts,scope}),'not_automatic');
 assert.equal(reason({...base,bank:'Chase'},'due',{...opts,scope}),'not_read_yet');
});
test('a connectable bank never read is not_read_yet; a hand entry is not a read',()=>{
 assert.deepEqual(Object.values(all({...base,bank:'Chase'})),Array(5).fill('not_read_yet'));
 const hand={...base,bank:'Chase',statement:9,fieldDates:{statement:'2026-11-07T00:00:00Z'},manualBill:{statement:'2026-11-07T00:00:00Z'}};
 assert.equal(reason(hand,'minimum'),'not_read_yet');
});
test('a partial read leaves the missing fields not_found',()=>{
 const card={...base,bank:'Chase',balance:5,fieldDates:{balance:'2026-11-09T10:00:00Z'}};
 assert.deepEqual(all(card),{balance:'value',statement:'not_found',minimum:'not_found',due:'not_found',autopay:'not_found'});
});
test('a Plaid link makes a card automatic; a null Plaid field is not_found',()=>{
 const card={...base,bank:'Wells Fargo',plaid:{itemId:'i',accountId:'a'},balance:5,fieldDates:{balance:'2026-11-09T10:00:00Z'},fieldSources:{balance:{method:'plaid'}}};
 assert.equal(reason(card,'due'),'not_found');
 assert.equal(reason(card,'balance'),'value');
});
test('a freshly linked Plaid card with no data is not_read_yet for every field',()=>{
 const card={...base,bank:'Wells Fargo',plaid:{itemId:'i',accountId:'a'}};
 assert.deepEqual(all(card),{balance:'not_read_yet',statement:'not_read_yet',minimum:'not_read_yet',due:'not_read_yet',autopay:'not_read_yet'});
});

test('paymentItem exposes why the due date is unknown and changes no state',()=>{
 const item=paymentItem({...base,bank:'Chase',statement:50,fieldDates:{statement:'2026-11-09T10:00:00Z'}},[],asOf);
 assert.equal(item.state,'unknown');assert.equal(item.dueReason,'not_found');
 assert.equal(paymentItem({...base,bank:'Capital One'},[],asOf).dueReason,'not_automatic');
 assert.equal(paymentItem({...base,bank:'Chase',due:'2026-11-25'},[],asOf).dueReason,null);
});
