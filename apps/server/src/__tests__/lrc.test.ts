import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeHtmlEntities,
  exportLrc,
  mergeLyricLayers,
  parseLrc,
} from '@m3/shared';

test('decodeHtmlEntities decodes numeric, hex, and named entities', () => {
  const input = 'I&#39;m &amp; &#x27;you&#x27;&#10;Line&#32;2&#58; OK';
  assert.equal(decodeHtmlEntities(input), "I'm & 'you'\nLine 2: OK");
});

test('parseLrc handles multi-timestamp lines, offset, and metadata', () => {
  const raw = [
    '[ti:Test Song]',
    '[ar:Test Artist]',
    '[offset:100]',
    '[00:10.50][00:30.00]Chorus line',
    '[00:20.125]Verse line',
  ].join('\n');

  const parsed = parseLrc(raw);
  assert.equal(parsed.synced, true);
  assert.equal(parsed.offsetMs, 100);
  assert.equal(parsed.meta.ti, 'Test Song');
  assert.equal(parsed.lines.length, 3);
  assert.equal(parsed.lines[0].timeMs, 10_600);
  assert.equal(parsed.lines[0].text, 'Chorus line');
  assert.equal(parsed.lines[1].timeMs, 20_225);
  assert.equal(parsed.lines[2].timeMs, 30_100);
});

test('mergeLyricLayers merges original, translation, and romaji within tolerance', () => {
  const orig = '[00:05.00]夢ならばどれほどよかったでしょう\n[00:10.00]未だにあなたのことを夢にみる';
  const trans = '[00:05.12]如果这一切都是梦境该有多好\n[00:10.20]至今仍会在梦中见到你';
  const roma = '[00:04.95]yume naraba dore hodo yokatta deshou\n[00:10.05]imada ni anata no koto wo yume ni miru';

  const merged = mergeLyricLayers(orig, trans, roma);
  assert.equal(merged.synced, true);
  assert.equal(merged.hasTranslation, true);
  assert.equal(merged.hasRomaji, true);
  assert.equal(merged.lines.length, 2);
  assert.equal(merged.lines[0].translation, '如果这一切都是梦境该有多好');
  assert.equal(merged.lines[0].romaji, 'yume naraba dore hodo yokatta deshou');
});

test('mergeLyricLayers falls back cleanly to plain unsynced text', () => {
  const plain = 'First line\nSecond line';
  const merged = mergeLyricLayers(plain);
  assert.equal(merged.synced, false);
  assert.equal(merged.lines.length, 2);
  assert.equal(merged.lines[0].timeMs, undefined);
  assert.equal(merged.lines[1].text, 'Second line');
});

test('exportLrc formats synced lines with translations', () => {
  const out = exportLrc([
    { timeMs: 65_230, text: 'Original', translation: '翻译' },
  ]);
  assert.equal(out, '[01:05.23]Original\n[01:05.23]翻译');
});
