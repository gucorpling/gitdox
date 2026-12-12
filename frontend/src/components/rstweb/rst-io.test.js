import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseSocialCalc, serializeSocialCalc, nodeExtents, withWords } from './rst-io.js';
import { parseRs4, serializeRs4, fitRs4Import } from './rs4.js';
import { normalizeRstConfig, checkSegmenterConflict } from './rst-config.js';
import { parseSocialCalc as parseSeg, serializeSocialCalc as serializeSeg } from '../segmenter/segmenter-io.js';
import { serializeSegmenterEdit } from '../segmenter/rst-segmentation.js';
import { makeRstReducer, createRstState, synchronizeRstState } from './rst-state.js';
import { reorderSocialCalcColumns, parseSocialCalcToSheetData, exportSocialCalc } from '../spreadsheet/io.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'examples');
const read = (name) => readFileSync(join(dir, name), 'utf8');
const EXAMPLES = ['simple', 'multinuc', 'signals'];
const CONFIG = {};

const key = (o) => JSON.stringify(o);
const canon = (model, { extents = true } = {}) => ({
  edus: model.edus.map((e) => ({ id: e.id, parent: e.parent, relname: e.relname, ...(extents ? { start: e.start, end: e.end } : {}) })),
  groups: model.groups.map((g) => ({ ...g })).sort((a, b) => a.id - b.id),
  secedges: model.secedges.map((e) => ({ ...e })).sort((a, b) => key(a).localeCompare(key(b))),
  signals: model.signals.map((s) => ({ ...s })).sort((a, b) => key(a).localeCompare(key(b)))
});

/** Gives an rs4 model the EDU token ranges of a spreadsheet, since rs4 text tokenization may differ */
const withSheetExtents = (model, sheetModel) => ({
  ...model,
  edus: model.edus.map((e, i) => ({ ...e, start: sheetModel.edus[i].start, end: sheetModel.edus[i].end }))
});

test('RST state and serialized node IDs stay aligned after pruning, undo and redo', () => {
  const config = { relations: { rst: ['evidence'], multinuc: ['joint'] } };
  const model = {
    edus: [
      { id: 1, start: 0, end: 1, parent: 4, relname: 'span' },
      { id: 2, start: 1, end: 2, parent: 1, relname: 'evidence' },
      { id: 3, start: 2, end: 3, parent: 6, relname: 'span' }
    ],
    groups: [
      { id: 4, kind: 'span', parent: 5, relname: 'evidence' },
      { id: 5, kind: 'span', parent: null, relname: null },
      { id: 6, kind: 'span', parent: 5, relname: 'span' }
    ],
    secedges: [{ source: 6, target: 2, relname: 'evidence' }],
    signals: [{ source: 6, type: 'dm', subtype: 'dm', tokens: [3] }]
  };
  const initialSheet = parseSocialCalc(withWords('', ['a', 'b', 'c'], config), config).sheet;
  let value = serializeSocialCalc(initialSheet, model, config);
  let state = createRstState(parseSocialCalc(value, config).model);
  const reducer = makeRstReducer(normalizeRstConfig(config));
  const apply = (action) => {
    const next = reducer(state, action);
    ({ state, value } = synchronizeRstState(next, parseSocialCalc(value, config).sheet, config));
    assert.deepEqual(canon(state.present), canon(parseSocialCalc(value, config).model));
  };

  apply({ type: 'attach', id: 1, parent: 5 });
  assert.deepEqual(state.present.groups.map((group) => group.id), [4, 5]);
  assert.equal(state.present.secedges[0].source, 5);
  assert.equal(state.present.signals[0].source, 5);
  apply({ type: 'undo' });
  assert.deepEqual(state.present.groups.map((group) => group.id), [4, 5, 6]);
  apply({ type: 'redo' });
  assert.deepEqual(state.present.groups.map((group) => group.id), [4, 5]);
});

test('spreadsheet compaction preserves last cell at a duplicate coordinate without merging distinct cells', () => {
  const raw = [
    'version:1.5',
    'cell:A1:t:tok', 'cell:B1:t:edu', 'cell:C1:t:node', 'cell:D1:t:node',
    'cell:A2:t:a', 'cell:A3:t:b',
    'cell:B2:t:1\\cjoint\\c4', 'cell:B3:t:2\\cjoint\\c4',
    'cell:C2:t:3\\cspan', 'cell:C2:t:4\\cmultinuc',
    'cell:D2:t:4\\cmultinuc',
    'sheet:c:4:r:3'
  ].join('\n');
  const reordered = reorderSocialCalcColumns(raw, ['tok', 'edu', 'node']);
  const cells = reordered.split('\n').filter((line) => /:t:4\\cmultinuc$/.test(line));
  assert.equal(cells.length, 2);
  assert.doesNotMatch(reordered, /:t:3\\cspan/);
  assert.deepEqual(canon(parseSocialCalc(reordered, CONFIG).model), canon(parseSocialCalc(raw, CONFIG).model));
  const { sheetData } = parseSocialCalcToSheetData(raw, { preferredColumnOrder: ['tok', 'edu', 'node'], maxColumnCount: 20 });
  assert.deepEqual(canon(parseSocialCalc(exportSocialCalc(sheetData), CONFIG).model), canon(parseSocialCalc(raw, CONFIG).model));
});

test('duplicate header coordinates use the last header in RST and spreadsheet views', () => {
  const raw = [
    'version:1.5', 'cell:A1:t:tok', 'cell:B1:t:edu',
    'cell:C1:t:node', 'cell:C1:t:other',
    'cell:A2:t:a', 'cell:B2:t:1', 'cell:C2:t:2\\cspan',
    'sheet:c:3:r:2'
  ].join('\n');
  assert.deepEqual(parseSocialCalc(raw, CONFIG).model.groups, []);
  const reordered = reorderSocialCalcColumns(raw, ['tok', 'edu', 'node']);
  assert.deepEqual(parseSocialCalc(reordered, CONFIG).model.groups, []);
});

for (const name of EXAMPLES) {
  test(`${name}: rs4 model survives a spreadsheet round trip`, () => {
    const mock = parseSocialCalc(read(`${name}.socialcalc`), CONFIG);
    const { model: rs4 } = parseRs4(read(`${name}.rs4`));
    const model = withSheetExtents(rs4, mock.model);

    const sc = serializeSocialCalc(mock.sheet, model, CONFIG);
    const again = parseSocialCalc(sc, CONFIG);
    assert.deepEqual(again.warnings, []);
    assert.deepEqual(canon(again.model), canon(model));

    // Writing is stable once canonical
    assert.equal(serializeSocialCalc(again.sheet, again.model, CONFIG), sc);
  });

  test(`${name}: rs4 export/import round trip`, () => {
    const { model, relations, signalTypes } = parseRs4(read(`${name}.rs4`));
    const words = model.edus.flatMap((e) => Array.from({ length: e.end - e.start }, (_, i) => `w${e.start + i}`));
    const xml = serializeRs4(model, words, { relations, signalTypes });
    const again = parseRs4(xml);
    assert.deepEqual(canon(again.model), canon(model));
    assert.deepEqual(again.relations, relations);
    assert.deepEqual(again.signalTypes, signalTypes);
  });
}

test('rs4 import is fitted to the document words and EDUs', () => {
  const imported = parseRs4(read('signals.rs4'));
  const doc = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const texts = doc.sheet.tokens.map((t) => t.text);
  const fit = fitRs4Import(imported, texts, doc.model);
  assert.equal(fit.error, undefined);
  assert.deepEqual(fit.model.edus.map((e) => [e.start, e.end]), doc.model.edus.map((e) => [e.start, e.end]));
  assert.deepEqual(fit.model.groups, imported.model.groups);
  assert.equal(fit.model.signals.length, imported.model.signals.length);
  assert.ok(fit.model.signals.every((s) => s.tokens.every((t) => t >= 1 && t <= texts.length)));
  const mismatch = fitRs4Import(imported, ['x', ...texts.slice(1)], doc.model);
  assert.match(mismatch.error, /text/);
  assert.equal(mismatch.mismatch, true);
});

test('rs4 import identifies EDU boundaries inside document tokens', () => {
  const imported = parseRs4('<rst><body><segment id="1">a</segment><segment id="2">b</segment></body></rst>');
  const result = fitRs4Import(imported, ['ab'], { edus: [] }, { adoptEdus: true });
  assert.equal(result.mismatch, true);
  assert.match(result.error, /inside a word/);
});

test('rs4 import preserves other annotations on matching sheets but not fresh sheets', () => {
  const imported = parseRs4('<rst><body><segment id="1">a b</segment></body></rst>');
  const existing = withWords('', imported.words, CONFIG).replace(
    'sheet:c:1:r:3', 'cell:B1:t:lemma\ncell:B2:t:old-annotation\nsheet:c:2:r:3'
  );
  const writeImport = (source) => {
    const parsed = parseSocialCalc(source, CONFIG);
    const fit = fitRs4Import(imported, parsed.sheet.tokens.map((token) => token.text), parsed.model, { adoptEdus: true });
    assert.equal(fit.error, undefined);
    return serializeSocialCalc(parsed.sheet, fit.model, CONFIG);
  };
  assert.match(writeImport(existing), /old-annotation/);
  const replacement = writeImport(withWords('', imported.words, CONFIG));
  assert.doesNotMatch(replacement, /old-annotation|lemma/);
  assert.deepEqual(parseSocialCalc(replacement, CONFIG).sheet.tokens.map((token) => token.text), imported.words);
});

test('rs4 import into an empty document or over conflicting EDUs', () => {
  const imported = parseRs4(read('signals.rs4'));
  const doc = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const reSegmented = { ...doc.model, edus: doc.model.edus.slice(1) };
  assert.equal(fitRs4Import(imported, doc.sheet.tokens.map((t) => t.text), reSegmented).conflict, true);
  const adopted = fitRs4Import(imported, doc.sheet.tokens.map((t) => t.text), reSegmented, { adoptEdus: true });
  assert.deepEqual(adopted.model.edus.map((e) => [e.start, e.end]), doc.model.edus.map((e) => [e.start, e.end]));

  for (const start of ['', null]) {
    const filled = parseSocialCalc(withWords(start, imported.words, CONFIG), CONFIG);
    assert.equal(filled.sheet.tokens.length, imported.words.length);
    const fit = fitRs4Import(imported, filled.sheet.tokens.map((t) => t.text), filled.model, { adoptEdus: true });
    assert.equal(fit.error, undefined);
    const back = parseSocialCalc(serializeSocialCalc(filled.sheet, fit.model, CONFIG), CONFIG);
    assert.equal(back.model.edus.length, imported.model.edus.length);
    assert.deepEqual(back.model.groups, imported.model.groups);
  }
});

test('simple and multinuc mock-ups agree with their rs4 files', () => {
  for (const name of ['simple', 'multinuc']) {
    const mock = parseSocialCalc(read(`${name}.socialcalc`), CONFIG);
    assert.deepEqual(mock.warnings, [], name);
    assert.deepEqual(canon(mock.model, { extents: false }), canon(parseRs4(read(`${name}.rs4`)).model, { extents: false }), name);
  }
});

test('multinuc and eRST layers are written in the expected cells', () => {
  const mock = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const model = withSheetExtents(parseRs4(read('signals.rs4')).model, mock.model);
  const lines = serializeSocialCalc(mock.sheet, model, CONFIG).split('\n');
  const cellText = (ref) => lines.find((l) => l.startsWith(`cell:${ref}:`))?.split(':')[3];
  assert.equal(cellText('C2'), '1\\cspan\\c5');
  assert.equal(cellText('C12'), '3\\cjoint-list\\c6');
  assert.equal(cellText('G12'), '3-2\\cjoint-sequence');
  // Two signals on the same token row share one cell
  assert.match(lines.find((l) => l.startsWith('cell:H2:')), /^cell:H2:t:6\\creference\\cpersonal_reference\\c1,6:/);
  assert.equal(cellText('H6'), '6\\cdm\\cdm\\c5');
  // Spans nest short to long and compact into few columns
  const nodeCols = new Set(lines.filter((l) => /^cell:[A-Z]+1:t:node:/.test(l)).map((l) => l.split(':')[1]));
  assert.ok(nodeCols.size <= 3, `expected at most 3 node columns, got ${nodeCols.size}`);
});

test('node extents are the hull of descendant EDUs', () => {
  const mock = parseSocialCalc(read('multinuc.socialcalc'), CONFIG);
  const ext = nodeExtents(mock.model);
  const root = mock.model.groups.find((g) => g.parent === null);
  assert.deepEqual(ext.get(root.id), [0, mock.sheet.tokens.length]);
});

test('mangled node cells, missing parents and cycles produce warnings, not exceptions', () => {
  const base = read('multinuc.socialcalc');
  const bad = base
    .replace('5\\cmultinuc\\ccausal-cause\\c1', '5\\cmultinuc\\ccausal-cause\\c99')
    .replace('6\\cspan\\cspan\\c7', 'junk')
    .replace('7\\cspan', '7\\cspan\\cspan\\c6');
  const { model, warnings } = parseSocialCalc(bad, CONFIG);
  assert.ok(warnings.some((w) => /missing parent 99/.test(w)));
  assert.ok(warnings.some((w) => /malformed node cell/.test(w)));
  model.groups.forEach((g) => assert.ok(g.parent === null || model.groups.some((p) => p.id === g.parent) || model.edus.some((p) => p.id === g.parent)));
});

test('a document without RST columns reads as an empty model and can be given a first tree', () => {
  const sc = read('simple.socialcalc').split('\n').filter((l) => !/^cell:[C-Z]/.test(l)).join('\n');
  const { model, sheet } = parseSocialCalc(sc, CONFIG);
  assert.equal(model.edus.length, 0);
  assert.equal(parseSocialCalc(serializeSocialCalc(sheet, model, CONFIG), CONFIG).sheet.cols.edu, undefined);
});

// Segmenter owns the EDU boundaries (and writes an empty value for new ones), the RST reader reconciles
const SEG_CONFIG = { words: 'tok', layers: { edu: ['|', 'green', ''] } };
const reSegment = (sc, edit) => {
  const seg = parseSeg(sc, SEG_CONFIG);
  const boundaries = { edu: new Set(seg.boundaries.edu) };
  edit(boundaries.edu);
  return serializeSeg(seg, boundaries, SEG_CONFIG);
};

test('splitting an EDU in the Segmenter renumbers ids and keeps all references intact', () => {
  const sc = read('signals.socialcalc');
  const before = parseSocialCalc(sc, CONFIG).model;
  const split = parseSocialCalc(reSegment(sc, (b) => b.add(6)), CONFIG);
  assert.deepEqual(split.warnings, []);
  const { model } = split;
  assert.equal(model.edus.length, before.edus.length + 1);
  assert.deepEqual(model.edus.map((e) => e.id), [1, 2, 3, 4, 5]);
  assert.equal(model.edus[2].parent, null); // the new EDU is an unattached root
  // old EDU 3 -> 4, old groups 5,6,7 -> 6,7,8
  assert.equal(model.edus[3].parent, before.edus[2].parent + 1);
  assert.deepEqual(model.secedges, before.secedges.map((e) => ({ ...e, source: e.source + 1 })));
  assert.deepEqual(model.signals.map((s) => s.source).sort(), before.signals.map((s) => (s.source > 2 ? s.source + 1 : s.source)).sort());
  assert.ok(model.groups.every((g) => g.id > 5));
});

test('merging EDUs in the Segmenter drops references to the vanished EDU with warnings', () => {
  const sc = read('signals.socialcalc');
  const merged = parseSocialCalc(reSegment(sc, (b) => b.delete(10)), CONFIG);
  assert.equal(merged.model.edus.length, 3);
  assert.deepEqual(merged.model.secedges, []);
  assert.ok(merged.warnings.some((w) => /secondary edge/.test(w)));
  assert.ok(merged.warnings.some((w) => /Dropped signal/.test(w)));
});

const editRstSegmentation = (sc, edit, segConfig = SEG_CONFIG, rstConfig = { edu: 'edu' }) => {
  const parsed = parseSeg(sc, segConfig);
  const boundaries = Object.fromEntries(Object.entries(parsed.boundaries).map(([name, starts]) => [name, new Set(starts)]));
  edit(boundaries);
  return serializeSegmenterEdit(parsed, boundaries, segConfig, rstConfig);
};

test('moving the Hawai‘i boundary prunes the invalid tree and matches the expected fixture', () => {
  const original = read('shift_original.socialcalc');
  const seg = parseSeg(original, SEG_CONFIG);
  const hyphen = seg.tokens.findIndex((t) => t.text === '-');
  assert.ok(hyphen > 0);
  const merged = editRstSegmentation(original, (b) => b.edu.delete(hyphen + 1));
  const shifted = editRstSegmentation(merged, (b) => b.edu.add(hyphen));
  const actual = parseSocialCalc(shifted, CONFIG);
  const expected = parseSocialCalc(read('shift_expected.socialcalc'), CONFIG);
  assert.deepEqual(actual.warnings, []);
  assert.deepEqual(canon(actual.model), canon(expected.model));
  assert.deepEqual(canon(actual.model, { extents: false }), canon(parseRs4(read('shift_expected.rs4')).model, { extents: false }));
});

test('moving the Hawai‘i boundary removes signals on deleted and detached relations', () => {
  const original = read('shift_original_signal.socialcalc');
  const initial = parseSocialCalc(original, CONFIG);
  assert.deepEqual(initial.warnings, []);
  assert.deepEqual(canon(initial.model, { extents: false }), canon(parseRs4(read('shift_original_signal.rs4')).model, { extents: false }));
  assert.deepEqual(initial.model.signals.map((s) => s.source).sort((a, b) => a - b), [4, 13]);

  const hyphen = initial.sheet.tokens.findIndex((t) => t.text === '-');
  const merged = editRstSegmentation(original, (b) => b.edu.delete(hyphen + 1));
  const afterMerge = parseSocialCalc(merged, CONFIG);
  assert.deepEqual(afterMerge.warnings, []);
  assert.deepEqual(afterMerge.model.signals, []);

  const shifted = editRstSegmentation(merged, (b) => b.edu.add(hyphen));
  const actual = parseSocialCalc(shifted, CONFIG);
  assert.deepEqual(actual.warnings, []);
  assert.deepEqual(canon(actual.model), canon(parseSocialCalc(read('shift_expected.socialcalc'), CONFIG).model));
});

test('EDU merging keeps signals on surviving relations and secondary edges', () => {
  const parsed = parseSocialCalc(read('shift_original_signal.socialcalc'), CONFIG);
  const model = {
    ...parsed.model,
    secedges: [
      { source: 4, target: 6, relname: 'elaboration' },
      { source: 3, target: 6, relname: 'elaboration' }
    ],
    signals: [
      ...parsed.model.signals,
      { source: 1, type: 'dm', subtype: 'dm', tokens: [1] },
      { source: 4, target: 6, type: 'dm', subtype: 'dm', tokens: [27] },
      { source: 3, target: 6, type: 'dm', subtype: 'dm', tokens: [23] }
    ]
  };
  const sc = serializeSocialCalc(parsed.sheet, model, CONFIG);
  const hyphen = parsed.sheet.tokens.findIndex((t) => t.text === '-');
  const merged = editRstSegmentation(sc, (b) => b.edu.delete(hyphen + 1));
  const shifted = editRstSegmentation(merged, (b) => b.edu.add(hyphen));
  const actual = parseSocialCalc(shifted, CONFIG);
  assert.deepEqual(actual.warnings, []);
  assert.deepEqual(actual.model.secedges, [model.secedges[0]]);
  assert.deepEqual(canon(actual.model).signals, canon({ ...model, signals: model.signals.slice(2, 4) }).signals);
});

test('EDU splits and merges remap surviving groups, secondary edges and signals across successive edits', () => {
  const original = read('signals.socialcalc');
  const rstConfig = { edu: 'edu', relations: { multinuc: ['joint-list'] } };
  const before = parseSocialCalc(original, rstConfig).model;
  const split = editRstSegmentation(original, (b) => b.edu.add(6), SEG_CONFIG, rstConfig);
  const afterSplit = parseSocialCalc(split, rstConfig);
  assert.deepEqual(afterSplit.warnings, []);
  assert.equal(afterSplit.model.edus[2].parent, null);
  assert.deepEqual(afterSplit.model.secedges, before.secedges.map((e) => ({ ...e, source: e.source + 1 })));
  assert.deepEqual(afterSplit.model.signals, before.signals.map((s) => ({
    ...s,
    source: s.source > 2 ? s.source + 1 : s.source,
    ...(s.target === undefined ? {} : { target: s.target > 2 ? s.target + 1 : s.target })
  })));
  const merged = editRstSegmentation(split, (b) => b.edu.delete(6), SEG_CONFIG, rstConfig);
  const afterMerge = parseSocialCalc(merged, rstConfig);
  assert.deepEqual(afterMerge.warnings, []);
  assert.deepEqual(canon(afterMerge.model), canon(before));
});

test('merge detaches children and drops edges and signals of the deleted EDU', () => {
  const original = read('signals.socialcalc');
  const rstConfig = { edu: 'edu', relations: { multinuc: ['joint-list'] } };
  const merged = editRstSegmentation(original, (b) => b.edu.delete(10), SEG_CONFIG, rstConfig);
  const result = parseSocialCalc(merged, rstConfig);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.model.secedges, []);
  assert.ok(result.model.signals.every((s) => s.target === undefined));
  assert.ok(result.model.groups.every((g) => g.parent === null || [...result.model.edus, ...result.model.groups].some((n) => n.id === g.parent)));
});

test('merge prunes group references and detaches children of a deleted EDU', () => {
  const cfg = { edu: 'edu', relations: { multinuc: ['joint-list'] } };
  const parsed = parseSocialCalc(read('signals.socialcalc'), cfg);
  const model = {
    ...parsed.model,
    edus: parsed.model.edus.map((e) => e.id === 3 ? { ...e, parent: 2, relname: 'elaboration' } : e),
    secedges: [...parsed.model.secedges, { source: 5, target: 4, relname: 'elaboration' }],
    signals: [...parsed.model.signals, { source: 5, target: 4, type: 'dm', subtype: 'dm', tokens: [12] }]
  };
  const sc = serializeSocialCalc(parsed.sheet, model, cfg);
  const changed = editRstSegmentation(sc, (b) => b.edu.delete(4), SEG_CONFIG, cfg);
  const result = parseSocialCalc(changed, cfg);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.model.edus[1].parent, null);
  assert.equal(result.model.groups.length, model.groups.length - 1);
  assert.deepEqual(result.model.secedges, []);
  assert.ok(result.model.signals.every((s) => s.target === undefined));
});

test('references in configured but hidden secondary edge and signal layers are updated', () => {
  const sc = read('signals.socialcalc');
  const cfg = { edu: 'edu', disable_secedge: true, use_signals: false };
  const changed = editRstSegmentation(sc, (b) => b.edu.add(6), SEG_CONFIG, cfg);
  const result = parseSocialCalc(changed, {});
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.model.secedges, [{ source: 4, target: 2, relname: 'joint-sequence' }]);
  assert.ok(result.model.signals.some((s) => s.source === 4 && s.target === 2));
});

test('custom RST column names and nested EDU insertions are honored', () => {
  const custom = read('signals.socialcalc')
    .replace(':t:tok:', ':t:word:')
    .replace(':t:edu:', ':t:unit:')
    .replaceAll(':t:node:', ':t:group:')
    .replace(':t:secedge:', ':t:edge:')
    .replace(':t:signal:', ':t:cue:');
  const cfg = { words: 'word', edu: 'unit', node: 'group', secedge: 'edge', signal: 'cue', relations: { multinuc: ['joint-list'] } };
  const segConfig = { words: 'word', nesting: true, layers: { sentence: ['||', 'blue', ''], unit: ['|', 'green', ''] } };
  const changed = editRstSegmentation(custom, (b) => { b.sentence.add(6); b.unit.add(6); }, segConfig, cfg);
  const result = parseSocialCalc(changed, cfg);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.model.edus.length, 5);
  assert.equal(result.model.secedges[0].source, 4);
  assert.ok(result.model.signals.some((s) => s.source === 4 && s.target === 2));
  assert.ok(parseSeg(changed, segConfig).boundaries.sentence.has(6));
});

test('RST reconciliation leaves other segmentations alone and refuses malformed trees', () => {
  const sc = read('signals.socialcalc');
  const segConfig = { words: 'tok', layers: { sentence: ['|', 'blue', ''], edu: ['|', 'green', ''] } };
  const other = editRstSegmentation(sc, (b) => b.sentence.add(6), segConfig);
  assert.deepEqual(canon(parseSocialCalc(other, CONFIG).model), canon(parseSocialCalc(sc, CONFIG).model));
  const malformed = sc.replace('5\\cmultinuc\\ccausal-cause\\c1', 'junk');
  assert.throws(() => editRstSegmentation(malformed, (b) => b.edu.add(6)), /Cannot update the RST tree/);
  assert.throws(() => editRstSegmentation(sc, (b) => b.edu.add(6), SEG_CONFIG, { words: 'missing' }), /different token boundaries/);
  const noEdus = sc.split('\n').filter((line) => !/^cell:C(?:[2-9]|\d{2,}):/.test(line)).join('\n');
  assert.throws(() => editRstSegmentation(noEdus, (b) => b.edu.add(6)), /no EDU segmentation/);
});

test('normalizeRstConfig supplies column defaults and inventories', () => {
  const cfg = normalizeRstConfig({ words: 'word', relations: { rst: ['a'], multinuc: 'b;c' }, signal_types: { dm: ['dm'] } });
  assert.equal(cfg.words, 'word');
  assert.equal(cfg.edu, 'edu');
  assert.deepEqual(cfg.relations, { rst: ['a'], multinuc: ['b', 'c'] });
  assert.deepEqual(cfg.signalTypes, { dm: ['dm'] });
});

test('layers can be switched off by flags or empty column names', () => {
  const base = { signal_types: { dm: ['dm'] } };
  const on = normalizeRstConfig(base);
  assert.deepEqual([on.useSecedge, on.useSignals, on.disableSpans, on.disableMultinucs], [true, true, false, false]);
  const off = normalizeRstConfig({ ...base, disable_secedge: true, use_signals: false, disable_spans: true, disable_multinucs: true });
  assert.deepEqual([off.useSecedge, off.useSignals, off.disableSpans, off.disableMultinucs], [false, false, true, true]);
  const empty = normalizeRstConfig({ ...base, secedge: '', signal: '' });
  assert.deepEqual([empty.useSecedge, empty.useSignals], [false, false]);

  // Switched-off layers are neither read nor touched
  const sc = read('signals.socialcalc');
  const parsed = parseSocialCalc(sc, { secedge: '', signal: '' });
  assert.deepEqual([parsed.model.secedges.length, parsed.model.signals.length], [0, 0]);
  assert.equal(serializeSocialCalc(parsed.sheet, parsed.model, { secedge: '', signal: '' }).includes('secedge'), true);
});

test('signals without tokens are kept at the first token of their node', () => {
  const mock = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const model = withSheetExtents(parseRs4(read('signals.rs4')).model, mock.model);
  const group = model.groups[0];
  model.signals.push({ source: group.id, type: 'genre', subtype: 'layout', tokens: [] });

  const sc = serializeSocialCalc(mock.sheet, model, CONFIG);
  const again = parseSocialCalc(sc, CONFIG);
  assert.deepEqual(again.warnings, []);
  assert.ok(again.model.signals.some((s) => s.type === 'genre' && s.subtype === 'layout' && s.tokens.length === 0));
  assert.equal(serializeSocialCalc(again.sheet, again.model, CONFIG), sc);
});

test('signals and secondary edges starting on the same row get their own columns', () => {
  const mock = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const model = withSheetExtents(parseRs4(read('signals.rs4')).model, mock.model);
  model.signals.push({ source: 3, type: 'lexical', subtype: 'indicative_word', tokens: [12, 13] });
  model.signals.push({ source: 4, type: 'graphical', subtype: 'colon', tokens: [12] });
  model.secedges.push({ source: 3, target: 1, relname: 'joint-list' });

  const sc = serializeSocialCalc(mock.sheet, model, CONFIG);
  const again = parseSocialCalc(sc, CONFIG);
  assert.deepEqual(again.warnings, []);
  assert.deepEqual(canon(again.model), canon(model));
  assert.equal(again.sheet.cols.signal.length, 3); // token 12 starts three signals
  assert.equal(again.sheet.cols.secedge.length, 2);
  assert.equal(serializeSocialCalc(again.sheet, again.model, CONFIG), sc);
  // Each cell holds one entry
  assert.ok(!sc.split('\n').some((l) => /^cell:[A-Z]+\d+:t:.*\\n/.test(l)));
});

test('empty surplus columns are deleted and later columns shift left', () => {
  const mock = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const model = withSheetExtents(parseRs4(read('signals.rs4')).model, mock.model);
  // Moving group 7's children up makes the tree shallower, so fewer node columns are needed
  const flat = { ...model, groups: model.groups.filter((g) => g.id !== 7).map((g) => (g.parent === 7 ? { ...g, parent: null, relname: null } : g)) };
  flat.edus = flat.edus.map((e) => (e.parent === 7 ? { ...e, parent: null, relname: null } : e));
  const lines = serializeSocialCalc(mock.sheet, flat, CONFIG).split('\n');
  const headers = lines.filter((l) => /^cell:[A-Z]+1:/.test(l)).map((l) => l.split(':').slice(1, 4).join(':'));
  assert.deepEqual(headers, ['A1:t:tok', 'B1:t:pos', 'C1:t:edu', 'D1:t:node', 'E1:t:node', 'F1:t:secedge', 'G1:t:signal']);
  const again = parseSocialCalc(lines.join('\n'), CONFIG);
  assert.deepEqual(again.warnings, []);
  assert.deepEqual(canon(again.model), canon(flat));
  assert.equal(lines.find((l) => l.startsWith('sheet:')).split(':')[2], String(headers.length));
  // Tokens and POS are untouched
  assert.equal(lines.filter((l) => /^cell:[AB]\d+:/.test(l)).length, 46);
});

test('a layer without any content keeps one empty column, extra ones are removed', () => {
  const mock = parseSocialCalc(read('signals.socialcalc'), CONFIG);
  const model = { edus: mock.model.edus.map((e) => ({ ...e, parent: null, relname: null })), groups: [], secedges: [], signals: [] };
  const out = serializeSocialCalc(mock.sheet, model, CONFIG);
  const again = parseSocialCalc(out, CONFIG);
  assert.equal(again.sheet.cols.node.length, 1);
  assert.equal(again.sheet.cols.secedge.length, 1);
  assert.equal(again.sheet.cols.signal.length, 1);
});

test('merged word cells count as one token in both the Segmenter and rstWeb', () => {
  const sc = [
    'version:1.5',
    'cell:A1:t:tok', 'cell:B1:t:edu',
    'cell:A2:t:a', 'cell:A3:t:b b:rowspan:2', 'cell:A5:t:c',
    'sheet:c:2:r:5'
  ].join('\n');
  const seg = parseSeg(sc, SEG_CONFIG);
  assert.deepEqual(seg.tokens.map((t) => t.text), ['a', 'b b', 'c']);
  const out = serializeSeg(seg, { edu: new Set([0, 1]) }, SEG_CONFIG);
  assert.ok(out.includes('cell:B2:'));
  assert.match(out, /cell:B3:t::f:1:tvf:1:rowspan:3/);
  const rst = parseSocialCalc(out, CONFIG);
  assert.deepEqual(rst.model.edus.map((e) => [e.start, e.end]), [[0, 1], [1, 3]]);
});

test('segmenter layer sharing the rstweb EDU column must not use words/sequential styles', () => {
  const layers = (style) => ({ layers: { edu: ['|', 'green', ...(style === undefined ? [] : [style])] } });
  assert.match(checkSegmenterConflict({}, layers('words')) ?? 'none', /none/);
  assert.match(checkSegmenterConflict({ edu: 'edu' }, layers('words')), /Configuration error/);
  assert.match(checkSegmenterConflict({ edu: 'edu' }, layers('sequential')), /Configuration error/);
  assert.match(checkSegmenterConflict({ edu: 'edu' }, layers(undefined)), /Configuration error/);
  assert.equal(checkSegmenterConflict({ edu: 'edu' }, layers('')), null);
  assert.equal(checkSegmenterConflict({ edu: 'edu' }, { layers: { edu: ['|', 'green', 'sequential', false] } }), null);
  assert.equal(checkSegmenterConflict({ edu: 'edu' }, { layers: { sentence: ['||', 'blue', 'sequential'] } }), null);
  assert.equal(checkSegmenterConflict({ edu: 'unit' }, layers('words')), null);
});

test('rs4 import leaves out secedge and signal columns of disabled layers instead of writing blank headers', () => {
  const cfg = { disable_secedge: true, use_signals: false };
  const sheet = parseSocialCalc(read('corrupt_empty_signals_no_rst.socialcalc'), cfg);
  const imported = parseRs4(read('corrupt_empty_signals_just_rst.rs4'));
  const { model, warnings } = fitRs4Import(imported, sheet.sheet.tokens.map((t) => t.text), sheet.model, { adoptEdus: true, config: normalizeRstConfig(cfg) });
  assert.equal(warnings.length, 2);
  assert.equal(model.secedges.length + model.signals.length, 0);
  const out = serializeSocialCalc(sheet.sheet, imported.model.edus.length ? { ...model, secedges: imported.model.secedges, signals: imported.model.signals } : model, cfg);
  assert.equal(out.split('\n').filter((l) => /^cell:[A-Z]+1:f:/.test(l)).length, 0, 'no header-less columns');
  assert.equal(out.split('\n').filter((l) => /^cell:[A-Z]+1:t:(secedge|signal):/.test(l)).length, 0);
});
