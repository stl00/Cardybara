// The brown theme (src/theme.js): text stays readable on every surface it sits on, light and dark, and no blue is left.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {theme} from 'antd';
import {LIGHT_THEME, DARK_THEME} from '../src/theme.js';
import {THEME} from '../scripts/web-build.mjs';

const parse = c => /^#\w{3}$/.test(c) ? parse('#' + [...c.slice(1)].map(x => x + x).join('')) : c.startsWith('#') ? [...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), 1] : (n => [n[0], n[1], n[2], n[3] ?? 1])(c.match(/[\d.]+/g).map(Number));
const over = (top, under) => { const [r, g, b, a] = parse(top), u = parse(under); return [r, g, b].map((v, i) => v * a + u[i] * (1 - a)); };
const lum = rgb => { const [r, g, b] = rgb.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8').split('\n');
const cssVar = (name, dark) => css.find(l => l.startsWith(dark ? '@media(prefers-color-scheme:dark){:root{--cb-' : ':root{--cb-')).match(new RegExp(`--cb-${name}:([^;}]+)`))[1];
const contrast = (text, under) => { const [a, b] = [lum(over(text, under)), lum(parse(under).slice(0, 3))].sort((x, y) => y - x); return (a + .05) / (b + .05); };

for (const [name, config] of [['light', LIGHT_THEME], ['dark', DARK_THEME]]) test(`${name}: text is at least 4.5:1 on its surface`, () => {
  const t = theme.getDesignToken(config), {Button, Tag, Menu, Dropdown, Badge, Checkbox, Radio} = config.components, dark = name === 'dark';
  const pairs = {
    'text on the page': [t.colorText, t.colorBgLayout], 'text on a card': [t.colorText, t.colorBgContainer],
    'secondary text on the page': [t.colorTextDescription, t.colorBgLayout], 'secondary text on a card': [t.colorTextDescription, t.colorBgContainer],
    'link on the page': [t.colorLink, t.colorBgLayout], 'link on a card': [t.colorLink, t.colorBgContainer],
    'selected tab on a card': [t.colorPrimary, t.colorBgContainer],
    'main button': [Button.primaryColor ?? t.colorTextLightSolid, t.colorPrimary], 'selected chip': [Tag?.colorTextLightSolid ?? t.colorTextLightSolid, t.colorPrimary],
    'selected menu item': [Menu?.itemSelectedColor ?? t.colorPrimary, t.controlItemBgActive],
    'faint label on a card': [t.colorTextTertiary, t.colorBgContainer],
    'solid red button': [Button.dangerColor ?? t.colorTextLightSolid, t.colorError], 'brown tag': [t.colorInfo, t.colorInfoBg],
    'red menu item': [Dropdown?.colorTextLightSolid ?? t.colorTextLightSolid, t.colorError], 'count badge': [Badge?.colorTextLightSolid ?? t.colorTextLightSolid, t.colorError],
    'checkbox mark': [Checkbox?.colorWhite ?? t.colorWhite, t.colorPrimary], 'radio dot': [Radio?.radioColor ?? t.colorWhite, t.colorPrimary],
    'faint chat text': [cssVar('text-faint', dark), t.colorBgContainer], 'muted chat text': [cssVar('text-muted', dark), t.colorBgContainer],
    'indicator': [cssVar('indicator', dark), t.colorBgContainer],
    'notice': [t.colorText, t.colorInfoBg], 'overdue on a card': [t.colorError, t.colorBgContainer], 'overdue tag': [t.colorError, t.colorErrorBg],
  };
  for (const [what, [text, under]] of Object.entries(pairs)) assert.ok(contrast(text, under) >= 4.5, `${what}: ${contrast(text, under).toFixed(2)} (${text} on ${under})`);
});

test('literal browns outside antd are the ones antd shows', () => {
  const [light, dark] = [LIGHT_THEME, DARK_THEME].map(c => theme.getDesignToken(c).colorPrimary);
  assert.deepEqual([cssVar('indicator', false), cssVar('indicator', true)], [light, dark]);
  const shell = readFileSync(new URL('../web/shell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes(`color:${light}`) && shell.includes(`color:${dark}`));
  assert.match(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), new RegExp(`theme-color" content="${THEME.light}"`));
});

test('no component asks antd for its preset blue', () => {
  for (const file of readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.jsx')))
    assert.doesNotMatch(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'), /["'](geek)?blue["']/, file);
});

test('the browser chrome uses the theme, and no default blue is left in the app', () => {
  assert.equal(THEME.light, LIGHT_THEME.token.colorPrimary);
  assert.equal(THEME.dark, DARK_THEME.token.colorBgContainer);
  for (const file of ['index.html', 'src/style.css', 'src/theme.js', 'src/i18n.jsx', 'web/shell.js', 'scripts/web-build.mjs'])
    assert.doesNotMatch(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), /#(1677ff|65a9f3|1668dc|4096ff|0958d9)/i, file);
});
