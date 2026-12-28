import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { skin } from '../public/skin.js';
import { TRACKS } from '../server/data.js';

const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('text stays readable on any team colour', () => {
  const levels = ['00', '33', '66', '99', 'cc', 'ff'];
  for (const r of levels) for (const g of levels) for (const b of levels) {
    const { paint, dark, deep } = skin(`#${r}${g}${b}`);
    assert.ok(contrast(paint, dark) >= 4.5, `dark on #${r}${g}${b}`);
    assert.ok(contrast('#fff4e6', deep) >= 4.5, `cream on #${r}${g}${b}`);
  }
  assert.equal(skin('nonsense').paint, '#ff5a36');
});

test('every circuit has a colour and a poster', () => {
  const css = readFileSync(new URL('../public/ui.css', import.meta.url), 'utf8');
  for (const { id } of TRACKS) {
    assert.match(css, new RegExp(`\\[data-place=${id}\\] \\{ --ink:`));
    assert.ok(existsSync(new URL(`../public/posters/${id}.jpg`, import.meta.url)));
  }
});
