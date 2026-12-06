// #678: card type fixes for issuers the catalogue does not know. All data is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cardProducts, matchCardProduct} from '../src/productCatalog.js';
import {applyCardProductChoices, withCardProductChoice} from '../src/cardProductChoice.js';
import {askName, needsSuggestion, requestSuggestion, suggestionFor, suggestionKey, withSuggestion} from '../src/productSuggestion.js';
import {scopedProducts, suggestionMessages, validateSuggestRequest} from '../src/productSuggestProtocol.js';
import {applyPlaid, plaidAccountName} from '../src/plaidCards.js';
import {buildWalletSummary, validateWalletSummary} from '../src/walletSummary.js';

const BANK = 'Synthetic Platypus Bank';
const US = cardProducts.filter(p => p.region === 'US');
const COBRAND = US.find(p => p.bank === 'Chase');
const generic = {id: 'g1', bank: BANK, region: 'US', currency: 'USD', tail: '4321', name: 'My nickname', identitySource: 'manual', genericBank: true,
  plaid: {accountId: 'acc_1', accountName: 'Synthetic Platypus Card'}};

test('an unknown issuer card takes any US product; a known issuer still takes only its own', () => {
  const choices = withCardProductChoice([], generic, COBRAND.id);
  const [card] = applyCardProductChoices([generic], choices);
  assert.equal(card.productChosen, true);
  assert.equal(matchCardProduct(card).product.id, COBRAND.id);
  assert.equal(card.bank, BANK, 'the bank is unchanged, so Plaid still matches the card');
  const hk = cardProducts.find(p => p.region === 'HK');
  assert.throws(() => withCardProductChoice([], generic, hk.id), /invalid_card_product/);
  const amex = US.find(p => p.bank === 'Amex US');
  assert.throws(() => withCardProductChoice([], {...generic, bank: 'Chase', genericBank: undefined}, amex.id), /invalid_card_product/);
});

test('a name alone matches an unknown issuer card only when it is an exact catalogue name (#838)', () => {
  const exact = matchCardProduct({...generic, name: COBRAND.name});
  assert.equal(exact.status, 'matched');
  assert.equal(exact.product.id, COBRAND.id);
  assert.equal(matchCardProduct({...generic, name: 'Chase ' + COBRAND.name + ' Visa Signature'}).status, 'unknown', 'loose steps never cross issuers');
  assert.equal(matchCardProduct(generic).status, 'unknown');
});

test('the AI is asked with the issuer and Plaid account name only', async () => {
  assert.equal(askName(generic), 'Synthetic Platypus Card');
  assert.equal(needsSuggestion(generic, []), true);
  const sent = [];
  const id = await requestSuggestion('', generic, async (url, o) => { sent.push(JSON.parse(o.body)); return {ok: true, json: async () => ({productId: COBRAND.id})}; });
  assert.equal(id, COBRAND.id);
  assert.deepEqual(sent[0], {bank: BANK, region: 'US', name: 'Synthetic Platypus Card'});
  assert.equal(suggestionFor(generic, withSuggestion([], generic, id)).id, COBRAND.id);
  assert.equal(suggestionKey(generic), suggestionKey({...generic, name: 'Renamed'}), 'a rename does not ask again');
  assert.equal(needsSuggestion({...generic, plaid: undefined}, []), false, 'without the Plaid name nothing is sent');
});

test('the whole-catalogue request fits the hosted proxy limit and carries no digits of the card', () => {
  assert.equal(scopedProducts(BANK, 'US').length, US.length);
  assert.equal(scopedProducts(BANK, 'HK').length, 0);
  const messages = suggestionMessages(validateSuggestRequest({bank: BANK, region: 'US', name: 'Synthetic Platypus Card 4321'}));
  assert.ok(messages.reduce((n, m) => n + m.content.length, 0) < 32000, 'COMPLETION_LIMITS.chars in gateway.js');
  assert.equal(JSON.parse(messages[1].content).cardName, 'Synthetic Platypus Card');
  assert.throws(() => validateSuggestRequest({bank: '<b>', region: 'US', name: 'Card'}), /unknown_bank/);
});

test("Plaid's account name travels with the filled card, without long digit runs", () => {
  const p = {itemId: 'i', accountId: 'a', institution: BANK, name: 'Plain', officialName: 'Official 123456789', mask: '4321', readAt: 1790000000, balance: 1};
  assert.equal(plaidAccountName(p), 'Official');
  const [card] = applyPlaid({cards: [generic]}, [p]).cards;
  assert.equal(card.plaid.accountName, 'Official');
});

test('the assistant summary includes a typed unknown-issuer card under the product bank, without the institution name', () => {
  const [typed] = applyCardProductChoices([generic], withCardProductChoice([], generic, COBRAND.id));
  const summary = buildWalletSummary({cards: [typed], day: '2026-11-28', language: 'en-US'});
  validateWalletSummary(summary);
  assert.equal(summary.cards[0].productId, COBRAND.id);
  assert.equal(summary.cards[0].bank, 'Chase');
  assert.ok(!JSON.stringify(summary).includes('Platypus'));
  assert.equal(buildWalletSummary({cards: [generic], day: '2026-11-28', language: 'en-US'}).cards.length, 0);
});
