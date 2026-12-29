// The brown theme (src/theme.js): text stays readable on every surface it sits on, light and dark, and no blue is left.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {theme} from 'antd';
import {LIGHT_THEME, DARK_THEME} from '../src/theme.js';
import {THEME} from '../scripts/web-build.mjs';

const parse = c => /^#\w{3}$/.test(c) ? parse('#' + [...c.slice(1)].map(x => x + x).join('')) : c.startsWith('#') ? [...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), 1] : (n => [n[0], n[1], n[2], n[3] ?? 1])(c.match(/[\d.]+/g).map(Number));
const over = (top, under) => { const [r, g, b, a] = parse(top), u = parse(under); return [r, g, b].map((v, i) => v * a + u[i] * (1 - a)); };
const lum = rgb => { const [r, g, b] = rgb.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (text, under) => { const [a, b] = [lum(over(text, under)), lum(parse(under).slice(0, 3))].sort((x, y) => y - x); return (a + .05) / (b + .05); };

for (const [name, config] of [['light', LIGHT_THEME], ['dark', DARK_THEME]]) test(`${name}: text is at least 4.5:1 on its surface`, () => {
  const t = theme.getDesignToken(config), {Button, Tag, Menu} = config.components;
  const pairs = {
    'text on the page': [t.colorText, t.colorBgLayout], 'text on a card': [t.colorText, t.colorBgContainer],
    'secondary text on the page': [t.colorTextDescription, t.colorBgLayout], 'secondary text on a card': [t.colorTextDescription, t.colorBgContainer],
    'link on the page': [t.colorLink, t.colorBgLayout], 'link on a card': [t.colorLink, t.colorBgContainer],
    'selected tab on a card': [t.colorPrimary, t.colorBgContainer],
    'main button': [Button.primaryColor ?? t.colorTextLightSolid, t.colorPrimary], 'selected chip': [Tag?.colorTextLightSolid ?? t.colorTextLightSolid, t.colorPrimary],
    'selected menu item': [Menu?.itemSelectedColor ?? t.colorPrimary, t.controlItemBgActive],
    'notice': [t.colorText, t.colorInfoBg], 'overdue on a card': [t.colorError, t.colorBgContainer], 'overdue tag': [t.colorError, t.colorErrorBg],
  };
  for (const [what, [text, under]] of Object.entries(pairs)) assert.ok(contrast(text, under) >= 4.5, `${what}: ${contrast(text, under).toFixed(2)} (${text} on ${under})`);
});

test('the browser chrome uses the theme, and no default blue is left in the app', () => {
  assert.equal(THEME.light, LIGHT_THEME.token.colorPrimary);
  assert.equal(THEME.dark, DARK_THEME.token.colorBgContainer);
  for (const file of ['index.html', 'src/style.css', 'src/theme.js', 'src/i18n.jsx', 'web/shell.js', 'scripts/web-build.mjs'])
    assert.doesNotMatch(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), /#(1677ff|65a9f3|1668dc|4096ff|0958d9)/i, file);
});
