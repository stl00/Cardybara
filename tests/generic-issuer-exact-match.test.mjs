// #838: a generic-issuer Plaid card (genericBank, no productId) is recognised by an exact catalogue name across issuers of
// its region; loose steps never cross issuers. Synthetic cards and products only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCardProduct} from '../src/productCatalog.js';
import {plaidWalletCard} from '../src/plaidCards.js';
import {needsCardType} from '../src/plaidLanding.js';

const generic = (name, extra = {}) => ({...plaidWalletCard({institution: 'Cardless', name, officialName: null, mask: '0000', currency: 'USD'}), region: 'US', ...extra});

test('a generic card with an exact catalogue name matches that product, keeping its own bank', () => {
  const card = generic('Bilt Palladium Card');
  assert.equal(card.genericBank, true);
  assert.equal(card.bank, 'Cardless');
  const m = matchCardProduct(card);
  assert.equal(m.status, 'matched');
  assert.equal(m.product.id, 'bilt-us-bilt-palladium-card');
  assert.equal(card.bank, 'Cardless', 'the card keeps its own bank');
  assert.equal(matchCardProduct({...card, region: 'HK'}).status, 'unknown', 'only products of the card\'s region');
});

test('a name two issuers share is ambiguous, never picked', () => {
  const products = [
    {id: 'x-alpha', bank: 'X', region: 'US', name: 'Numbat Rewards Card', aliases: []},
    {id: 'y-alpha', bank: 'Y', region: 'US', name: 'Synthetic Numbat', aliases: ['Numbat Rewards Card']},
    {id: 'z-alpha', bank: 'Z', region: 'HK', name: 'Numbat Rewards Card', aliases: []},
  ];
  const m = matchCardProduct({bank: 'Cardless', region: 'US', genericBank: true, name: 'Numbat Rewards Card'}, products);
  assert.equal(m.status, 'ambiguous');
  assert.deepEqual(m.candidates, ['x-alpha', 'y-alpha']);
  assert.equal(m.product, undefined);
  const one = matchCardProduct({bank: 'Cardless', region: 'US', genericBank: true, name: 'Synthetic Numbat'}, products);
  assert.equal(one.status, 'matched');assert.equal(one.product.id, 'y-alpha');
});

test('generic, network-only and loose-only names stay unknown; known issuers do not cross banks', () => {
  for (const n of ['CREDIT CARD', 'Visa Signature', 'Palladium', 'Palladium Visa Signature', 'Palladium Card', 'Bilt Palladium World Elite Mastercard', 'Platinum Card'])
    assert.equal(matchCardProduct(generic(n)).status, 'unknown', n);
  assert.equal(matchCardProduct({bank: 'Chase', region: 'US', name: 'Bilt Palladium Card'}).status, 'unknown', 'a known issuer keeps its own scope');
  assert.equal(matchCardProduct({bank: 'Cardless', region: 'US', name: 'Bilt Palladium Card'}).status, 'unknown', 'only a generic-issuer card crosses');
});

test('the landing asks no type for a matched generic card, and still asks for an unknown one', () => {
  assert.equal(needsCardType(generic('Bilt Palladium Card')), false);
  assert.equal(needsCardType(generic('CREDIT CARD')), true);
  assert.equal(needsCardType(generic('Visa Signature')), true);
});
