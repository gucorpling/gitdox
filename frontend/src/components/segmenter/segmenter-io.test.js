import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLayers, parseSocialCalc, serializeSocialCalc } from './segmenter-io.js';

const sheet = [
  'version:1.5',
  'cell:A1:t:tok', 'cell:B1:t:p', 'cell:C1:t:sent',
  'cell:A2:t:one', 'cell:A3:t:two', 'cell:A4:t:three',
  'cell:B2:t:original:f:9:rowspan:2', 'cell:B4:t:second:f:7',
  'cell:C2:t:old:rowspan:3',
  'sheet:c:3:r:4'
].join('\n');

test('layers are editable unless explicitly disabled, including list-style configuration', () => {
  const layers = normalizeLayers({ layers: [
    { p: ['<>', 'red', '', false] },
    { sent: ['|||', 'blue', 'sequential', true] },
    { edu: ['|', 'green'] }
  ] });
  assert.deepEqual(layers.map(({ name, editable }) => [name, editable]), [
    ['p', false], ['sent', true], ['edu', true]
  ]);
});

test('editing another layer preserves display-only cells and does not create missing columns', () => {
  const config = { words: 'tok', layers: {
    p: ['<>', 'red', 'sequential', false],
    missing: ['!', 'gray', 'words', false],
    sent: ['|||', 'blue', 'sequential']
  } };
  const parsed = parseSocialCalc(sheet, config);
  const updated = serializeSocialCalc(parsed, { ...parsed.boundaries, sent: new Set([0, 1]) }, config);
  assert.deepEqual(updated.split('\n').filter((line) => /^cell:B/.test(line)),
    sheet.split('\n').filter((line) => /^cell:B/.test(line)));
  assert.doesNotMatch(updated, /cell:[A-Z]+1:t:missing/);
  assert.match(updated, /cell:C2:t:1:f:1:tvf:1/);
  assert.match(updated, /cell:C3:t:2:f:1:tvf:1:rowspan:2/);
});

test('empty display-only layers do not inherit invented nested breaks', () => {
  const config = { words: 'tok', nesting: true, layers: {
    p: ['<>', 'red', '', false],
    missing: ['!', 'gray', '', false],
    sent: ['|||', 'blue', 'sequential']
  } };
  const parsed = parseSocialCalc(sheet.replace('cell:C2:t:old:rowspan:3', 'cell:C2:t:old:rowspan:2\ncell:C4:t:next'), config);
  assert.deepEqual([...parsed.boundaries.missing], [0]);
});
