import assert from 'node:assert/strict';
import test from 'node:test';
import { english } from '../src/lib/en';
import { getLanguage, setLanguage, tr, trackCount } from '../src/lib/i18n';

test('switching language preserves track titles and handles track counts', (t) => {
  t.after(() => setLanguage('zh-CN'));
  assert.equal(getLanguage(), 'zh-CN');
  assert.equal(trackCount(1), '1 首');
  const title = '收藏 $& {1}';
  assert.equal(tr('正在播放《{0}》', title), '正在播放《收藏 $& {1}》');

  setLanguage('en-US');
  assert.equal(tr('界面语言'), 'Language');
  assert.equal(tr('正在播放《{0}》', title), 'Playing “收藏 $& {1}”');
  assert.equal(tr('未知标签'), '未知标签');
  assert.equal(trackCount(0), '0 tracks');
  assert.equal(trackCount(1), '1 track');
  assert.equal(trackCount(2), '2 tracks');

  setLanguage('zh-CN');
  assert.equal(tr('界面语言'), '界面语言');
});

test('English messages preserve all substitution arguments', () => {
  const placeholders = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort();
  for (const [key, translation] of Object.entries(english)) {
    assert.deepEqual(placeholders(translation), placeholders(key), key);
  }
});
