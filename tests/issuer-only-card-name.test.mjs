// #801: a name that only names the card's issuer (any US issuer, or a generic-issuer institution) is generic, so a
// chosen card type replaces it. Names with a product word stay. Synthetic tails and institutions only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {presentCard,genericCardName,productDisplayName} from '../src/cardName.js';
import {applyCardProductChoices} from '../src/cardProductChoice.js';

const card = (bank, name, extra = {}) => ({id: 'c1', bank, region: 'US', tail: '4321', identitySource: 'plaid', name, ...extra});

test('issuer-only names are generic for every US issuer', () => {
  for (const [bank, name] of [
    ['Capital One', 'Capital One Credit Card'], ['Discover', 'Discover Card'], ['Wells Fargo', 'Wells Fargo Visa Signature'],
    ['Barclays', 'Barclays World Elite Mastercard'], ['Barclays', 'Barclaycard Mastercard'], ['Bilt', 'Bilt Mastercard'],
    ['Chase', 'Chase Credit Card'], ['U.S. Bank', 'U.S. Bank Visa'], ['Example Credit Union', 'Example Credit Union Visa'],
  ]) assert.ok(genericCardName(card(bank, name)), name);
});

test('names with a product word are not generic', () => {
  for (const [bank, name] of [
    ['Capital One', 'Capital One Venture X'], ['Discover', 'Discover it Cash Back'], ['Discover', 'Discover it'],
    ['Wells Fargo', 'Wells Fargo Active Cash'], ['Bilt', 'Bilt Blue'], ['Example Credit Union', 'Example Credit Union Platinum Rewards'],
    ['Capital One', 'One Card'],
  ]) assert.ok(!genericCardName(card(bank, name)), name);
});

test('a Plaid Capital One card named only by its issuer shows the chosen type; a typed name is kept', () => {
  const ID = 'capital-one-us-venture-x-rewards-credit-card';
  const chosen = c => applyCardProductChoices([c], [{cardId: c.id, productId: ID}])[0];
  for (const language of ['zh-CN', 'en-US']) {
    const shown = presentCard(chosen(card('Capital One', 'Capital One Credit Card')), language);
    assert.equal(shown.name, productDisplayName(ID, language), language);
    assert.equal(shown.pageName, 'Capital One Credit Card');
  }
  const typed = chosen(card('Capital One', 'Capital One Credit Card', {userSet: ['name']}));
  assert.equal(presentCard(typed, 'en-US').name, 'Capital One Credit Card');
});
