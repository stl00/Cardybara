// #1290: an imperative modal.confirm gets a back layer. Back destroys it and counts as Cancel (so a Promise waiting on
// the dialog, like the dictation consent, resolves false); any other close releases the layer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmOnLayers} from '../src/backLayer.js';

const setup = () => {
  const log = {closeLayer: null, released: 0, destroyed: 0, options: null};
  const layers = {add: close => { log.closeLayer = close; return () => { log.released++; }; }};
  const modal = {confirm: options => { log.options = options; return {destroy: () => { log.destroyed++; }}; }};
  return {log, layers, modal};
};

test('Back destroys the confirm and runs onCancel once', () => {
  const {log, layers, modal} = setup();
  let cancelled = 0;
  confirmOnLayers(layers, modal, {title: 'x', onCancel: () => { cancelled++; }});
  log.closeLayer();
  log.closeLayer();
  assert.equal(log.destroyed, 1);
  assert.equal(cancelled, 1);
});

test('Back on a dictation-style consent resolves false', async () => {
  const {log, layers, modal} = setup();
  const answer = new Promise(resolve => confirmOnLayers(layers, modal, {onOk: () => resolve(true), onCancel: () => resolve(false)}));
  log.closeLayer();
  assert.equal(await answer, false);
});

test('closing another way releases the layer and runs the caller afterClose', () => {
  const {log, layers, modal} = setup();
  let after = 0, cancelled = 0;
  confirmOnLayers(layers, modal, {afterClose: () => { after++; }, onCancel: () => { cancelled++; }});
  log.options.afterClose();
  assert.equal(log.released, 1);
  assert.equal(after, 1);
  log.closeLayer();
  assert.equal(cancelled, 0, 'a late Back does nothing once closed');
});
