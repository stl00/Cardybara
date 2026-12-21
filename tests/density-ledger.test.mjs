// #1288: the density check measures the Credits page's Ledger panel. On the real panel (dist/web, loopback only), an
// injected always-on line or icon button without a name fails each ledger screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withPhone} from './helpers/mobile-chrome.mjs';
import {prepareWebTestBuild} from './helpers/web-test-build.mjs';
import {findChrome} from '../scripts/dev-collector/chrome-launcher.mjs';
import {SCREENS} from '../scripts/density-budgets.mjs';
import {ROUTES, runDensity} from '../scripts/density-check.mjs';

let buildDir;
const chrome = await findChrome().then(() => { buildDir = prepareWebTestBuild(); return withPhone(async () => true, {dir: buildDir}); }, () => false).then(ok => ok || false, err => {
  if (process.env.GITHUB_ACTIONS) throw err;
  console.warn('Chrome found but cannot start here, phone tests skipped: ' + err.message);
  return false;
});
const skip = !chrome && 'no working Chrome on this machine';

const inject = html => `document.querySelector('.wallet-ledger-drawer.ant-drawer-open .wallet-ledger').insertAdjacentHTML('afterbegin',${JSON.stringify(html)})`;
const PARAGRAPH = '<div class="ant-typography ant-typography-secondary">A synthetic caveat that is always on the panel.</div>';
const ICON_BUTTON = '<button type="button"><span class="anticon" aria-hidden="true">i</span></button>';

// The real screen and route, then the injected element.
const failures = async (id, html) => {
  const screen = SCREENS.find(s => s.id === id), key = screen.route || screen.id;
  const routes = {[key]: async c => { await ROUTES[key](c); if (html) await c.evaluate(inject(html)); }};
  const result = await runDensity({dir: buildDir, screens: [screen], routes});
  return result.rows.filter(r => r.failed).map(r => r.metric);
};

for (const id of ['ledger', 'ledger-busy', 'desktop-ledger']) {
  test(`${id}: the panel is within budget; an always-on paragraph or an unnamed icon button fails it`, {timeout: 180000, skip}, async () => {
    assert.deepEqual(await failures(id), []);
    assert.deepEqual(await failures(id, PARAGRAPH), ['paragraphs']);
    assert.deepEqual(await failures(id, ICON_BUTTON), ['unnamed']);
  });
}
