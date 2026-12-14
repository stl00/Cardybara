// A Plaid-added card the catalogue recognises shows its catalogue name; a typed name stays (#839). Synthetic cards only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {presentCard,productDisplayName} from '../src/cardName.js';
import {newWalletCard} from '../src/walletRegistry.js';
import {matchCardProduct} from '../src/productCatalog.js';

const plaidCard = (bank, name, extra = {}) => ({...newWalletCard({bank, tail: '1234', name}, 'p1'), plaid: {accountName: name}, ...extra});

test('a paired Plaid card that matches a product shows the catalogue name in each language', () => {
  const c = plaidCard('Chase', 'CHASE FREEDOM UNLIMITED');
  const id = matchCardProduct({...c, name: 'Freedom Unlimited'}).product.id;
  for (const lang of ['en-US', 'zh-CN', 'zh-TW']) {
    const s = presentCard(c, lang);
    assert.equal(s.name, productDisplayName(id, lang), lang);
    assert.equal(s.pageName, 'CHASE FREEDOM UNLIMITED');
    assert.equal(s.productId, id);
  }
  assert.notEqual(presentCard(c, 'en-US').name, 'CHASE FREEDOM UNLIMITED');
});

test('Capital One VENTURE X is recognised too', () => {
  const s = presentCard(plaidCard('Capital One', 'VENTURE X'), 'en-US');
  assert.notEqual(s.name, 'VENTURE X');
  assert.equal(s.pageName, 'VENTURE X');
});

test('negative controls: typed name, unpaired card, unrecognised Plaid name', () => {
  assert.equal(presentCard(plaidCard('Chase', 'CHASE FREEDOM UNLIMITED', {userSet: ['name']}), 'en-US').name, 'CHASE FREEDOM UNLIMITED');
  const typed = newWalletCard({bank: 'Chase', tail: '1234', name: 'Freedom Unlimited'}, 'm1');
  assert.equal(presentCard(typed, 'zh-CN').name, 'Freedom Unlimited', 'not paired with Plaid');
  const renamed = plaidCard('Chase', 'CHASE FREEDOM UNLIMITED', {name: 'Freedom Unlimited'});
  assert.equal(presentCard(renamed, 'zh-CN').name, 'Freedom Unlimited', 'name no longer Plaid\'s');
  const generic = presentCard(plaidCard('Chase', 'CREDIT CARD'), 'en-US');
  assert.equal(generic.name, 'CREDIT CARD');
});
