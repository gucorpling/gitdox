import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseRs4 } from './rs4.js';
import { normalizeRstConfig, relationLabel, relationStyle } from './rst-config.js';
import {
  attachNode, attachAsSatellite, mergeUp, mergeUpCandidates, unlinkNode, insertParent, setRelation, addSecedge, removeSecedge, setSignals, removeSignalsAtToken,
  getNode, childrenOf, computeLayout
} from './rst-model.js';
import { createRstState, makeRstReducer, canUndo, canRedo } from './rst-state.js';
import { buildEdgeSpecs, relationOptions, newSignal, signalColorIndex, signalColorStyle } from './rst-edges.js';
import { isRstValidationCurrent, rstValidationByNode } from './rst-validation.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'examples');
const load = (name) => parseRs4(readFileSync(join(dir, `${name}.rs4`), 'utf8'));

const examplesCfg = (name) => {
  const { relations } = load(name);
  return normalizeRstConfig({ relations });
};

const edu = (id, parent = null, relname = null) => ({ id, start: id, end: id, parent, relname });
const base = (extra = {}) => ({ edus: [edu(1), edu(2), edu(3)], groups: [], secedges: [], signals: [], ...extra });
const C = normalizeRstConfig({ relations: { rst: ['elaboration', 'evidence'], multinuc: ['joint', 'sequence'] } });

test('RST validation tooltips collect the matching rules for each node', () => {
  const validation = { results: [
    { domain: 'rst', rule: 'missing_hierarchy !exists', nodes: [1, 4] },
    { domain: 'rst', rule: 'multiple_flat !exists', nodes: [1] },
    { domain: 'rst', rule: 'missing_hierarchy !exists', nodes: [1] },
    { domain: 'rst', rule: 'single_multinuc !exists', nodes: [] },
    { domain: 'spreadsheet', rule: 'pos exists', nodes: [2] }
  ] };
  assert.deepEqual([...rstValidationByNode(validation)], [
    [1, 'missing_hierarchy !exists\nmultiple_flat !exists'],
    [4, 'missing_hierarchy !exists']
  ]);
  assert.equal(rstValidationByNode(null).size, 0);
});

test('RST highlights require validation for the saved, unedited document version', () => {
  const validation = { status: 'ready', content_modified_at: 123 };
  assert.equal(isRstValidationCurrent(validation, 123, false), true);
  assert.equal(isRstValidationCurrent(validation, 123, true), false);
  assert.equal(isRstValidationCurrent(validation, 124, false), false);
  assert.equal(isRstValidationCurrent({ status: 'ready' }, 123, false), false);
  assert.equal(isRstValidationCurrent({ ...validation, status: 'validating' }, 123, false), false);
});

test('layout of multinuc example matches the legacy rendered geometry', () => {
  const { model } = load('multinuc');
  const { nodes } = computeLayout(model, examplesCfg('multinuc'));
  const g = (id) => nodes.get(id);
  assert.deepEqual([g(5).x, g(5).width, g(5).y, g(5).anchorX], [100, 196, 200, 164]);
  assert.deepEqual([g(6).width, g(6).y], [296, 140]);
  assert.deepEqual([g(7).width, g(7).y], [396, 80]);
  assert.deepEqual([1, 2, 3, 4].map((i) => g(i).y), [200, 260, 260, 140]);
});

test('layout of simple example: group geometry as a set', () => {
  const { model } = load('simple');
  const { nodes } = computeLayout(model, examplesCfg('simple'));
  const groups = model.groups.map((x) => nodes.get(x.id)).map((n) => [n.width, n.y]).sort();
  assert.deepEqual(groups, [[196, 140], [296, 80]]);
  assert.deepEqual([1, 2, 3].map((i) => nodes.get(i).y), [200, 200, 140]);
});

test('large nested spans retain positive stacking order, with narrower controls on top', () => {
  const model = base({
    edus: Array.from({ length: 205 }, (_, i) => edu(i + 1, i < 204 ? 206 : 207, 'joint')),
    groups: [
      { id: 206, kind: 'multinuc', parent: 207, relname: 'joint' },
      { id: 207, kind: 'multinuc', parent: null, relname: null }
    ]
  });
  const { nodes } = computeLayout(model, C);
  assert.deepEqual([nodes.get(206).left, nodes.get(206).right], [1, 204]);
  assert.deepEqual([nodes.get(207).left, nodes.get(207).right], [1, 205]);
  assert.ok(nodes.get(207).z > 0);
  assert.ok(nodes.get(206).z > nodes.get(207).z);
});

test('attach sets default relation, rejects cycles, and is a no-op when unchanged', () => {
  const r = attachNode(base(), C, 1, 2);
  assert.equal(r.error, undefined);
  assert.equal(getNode(r.model, 1).relname, 'elaboration');
  assert.equal(attachNode(r.model, C, 2, 1).error !== undefined, true);
  assert.equal(attachNode(r.model, C, 1, 2).model, r.model);
});

test('attach as satellite preserves multinuc siblings and uses the RST default', () => {
  const m = base({
    edus: [edu(1, 4, 'joint'), edu(2), edu(3, 4, 'joint')],
    groups: [{ id: 4, kind: 'multinuc', parent: null, relname: null }]
  });
  const result = attachAsSatellite(m, C, 2, 4);
  assert.equal(result.error, undefined);
  assert.equal(getNode(result.model, 2).relname, C.defaultRst);
  assert.deepEqual(childrenOf(result.model, 4).filter((child) => child.id !== 2).map((child) => child.relname), ['joint', 'joint']);
  assert.equal(result.model.groups[0].kind, 'multinuc');
  assert.equal(m.edus[1].parent, null);
});

test('attach as satellite preserves a prior RST relation in one undoable action', () => {
  const m = base({
    edus: [edu(1, 5, 'joint'), edu(2, 3, 'evidence'), edu(3), edu(4, 5, 'joint')],
    groups: [{ id: 5, kind: 'multinuc', parent: null, relname: null }]
  });
  const reduce = makeRstReducer(C);
  const state = reduce(createRstState(m), { type: 'attachAsSatellite', id: 2, parent: 5 });
  assert.equal(state.error, null);
  assert.equal(getNode(state.present, 2).parent, 5);
  assert.equal(getNode(state.present, 2).relname, 'evidence');
  assert.deepEqual(childrenOf(state.present, 5).filter((child) => child.id !== 2).map((child) => child.relname), ['joint', 'joint']);
  assert.equal(state.past.length, 1);
});

test('merge up removes a redundant span, keeping satellites and the span\'s own place', () => {
  const m = base({
    edus: [edu(1, 5, 'joint'), edu(2, 5, 'joint'), edu(3, 6, 'evidence')],
    groups: [
      { id: 5, kind: 'multinuc', parent: 6, relname: 'span' },
      { id: 6, kind: 'span', parent: null, relname: null }
    ],
    secedges: [{ source: 3, target: 6, relname: 'evidence' }],
    signals: [{ source: 3, target: 6, type: 'dm', subtype: 'dm', tokens: [3] }]
  });
  assert.deepEqual([...mergeUpCandidates(m, C)], [5]);
  const reduce = makeRstReducer(C);
  const st = reduce(createRstState(m), { type: 'mergeUp', id: 5 });
  assert.equal(st.error, null);
  assert.equal(st.present.groups.length, 1);
  assert.deepEqual(getNode(st.present, 5), { id: 5, kind: 'multinuc', parent: null, relname: null });
  assert.deepEqual(getNode(st.present, 3), { id: 3, kind: 'edu', parent: 5, relname: 'evidence' });
  assert.deepEqual(st.present.secedges, [{ source: 3, target: 5, relname: 'evidence' }]);
  assert.equal(st.present.signals[0].target, 5);
  assert.equal(st.past.length, 1);
  assert.equal(reduce(reduce(st, { type: 'undo' }), { type: 'redo' }).past.length, 1);
});

test('merge up is refused for nodes with satellites or without a span parent', () => {
  const m = base({
    edus: [edu(1, 4, 'span'), edu(2, 1, 'evidence'), edu(3, 4, 'evidence')],
    groups: [{ id: 4, kind: 'span', parent: null, relname: null }]
  });
  assert.equal(mergeUpCandidates(m, C).size, 0);
  assert.ok(mergeUp(m, C, 1).error);
  assert.ok(mergeUp(m, C, 3).error);
});

test('multinuc children and the root span are not merge-up candidates', () => {
  const m = insertParent(base(), C, 1, 'span').model;
  assert.deepEqual([...mergeUpCandidates(m, C)], [1]);
  assert.equal(mergeUp(m, C, 1).model.groups.length, 0);
});

test('moving a span nucleus into an occupied span matches the expected tree', () => {
  const { model: before, relations } = load('double_span_before');
  const { model: expected } = load('double_span_after_expected');
  const cfg = normalizeRstConfig({ relations });
  const result = attachNode(before, cfg, 11, 14);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.model, expected);
  assert.equal(getNode(before, 11).parent, 18);
});

test('moving a nucleus into a separate occupied span makes it a satellite', () => {
  const m = base({
    edus: [edu(1, 4, 'span'), edu(2, 5, 'span'), edu(3)],
    groups: [
      { id: 4, kind: 'span', parent: null, relname: null },
      { id: 5, kind: 'span', parent: null, relname: null }
    ]
  });
  const result = attachNode(m, C, 1, 5);
  assert.equal(result.error, undefined);
  assert.equal(getNode(result.model, 1).relname, C.defaultRst);
  assert.deepEqual(childrenOf(result.model, 5).filter((child) => child.relname === 'span').map((child) => child.id), [2]);
  assert.equal(getNode(result.model, 4), undefined);
});

test('moving a nucleus into its grandparent replaces the pruned span nucleus', () => {
  const m = base({
    edus: [edu(1, 4, 'span'), edu(2, 4, 'evidence'), edu(3, 5, 'evidence')],
    groups: [
      { id: 4, kind: 'span', parent: 5, relname: 'span' },
      { id: 5, kind: 'span', parent: null, relname: null }
    ]
  });
  const result = attachNode(m, C, 1, 5);
  assert.equal(result.error, undefined);
  assert.equal(getNode(result.model, 4), undefined);
  assert.deepEqual(getNode(result.model, 1), { id: 1, kind: 'edu', parent: 5, relname: 'span' });
  assert.equal(getNode(result.model, 2).parent, null);
  assert.equal(getNode(result.model, 3).parent, 5);
});

test('setting a second span nucleus is rejected', () => {
  const m = insertParent(base(), C, 1, 'span').model;
  const withSatellite = attachNode(m, C, 2, 4).model;
  const result = setRelation(withSatellite, C, 2, 'span');
  assert.ok(result.error);
  assert.equal(result.model, withSatellite);
});

test('insertParent span/multinuc and relation handling', () => {
  let m = attachNode(base(), C, 1, 2).model;
  m = insertParent(m, C, 2, 'span').model;
  const span = m.groups[0];
  assert.equal(getNode(m, 2).parent, span.id);
  assert.equal(getNode(m, 2).relname, 'span');
  const mn = insertParent(base(), C, 1, 'multinuc').model;
  assert.equal(getNode(mn, 1).relname, C.defaultMultinuc);
  assert.equal(setRelation(mn, C, 1, 'elaboration').error !== undefined, true);
  assert.equal(setRelation(mn, C, 1, 'span').error !== undefined, true);
});

test('multinuc relation change propagates to siblings', () => {
  let m = insertParent(base(), C, 1, 'multinuc').model;
  const mid = m.groups[0].id;
  m = attachNode(m, C, 2, mid).model;
  m = setRelation(m, C, 2, 'sequence').model;
  assert.deepEqual(childrenOf(m, mid).map((n) => n.relname), ['sequence', 'sequence']);
});

test('unlinking the only nucleus prunes the span and orphans satellites', () => {
  let m = attachNode(base(), C, 1, 2).model;
  m = insertParent(m, C, 2, 'span').model;
  const spanId = m.groups[0].id;
  m = attachNode(m, C, 3, spanId).model; // span nucleus 2? 3 gets span-compatible relation
  m = unlinkNode(m, C, 2).model;
  assert.equal(getNode(m, 1).parent, 2);
  const m2 = unlinkNode(insertParent(base(), C, 1, 'span').model, C, 1).model;
  assert.equal(m2.groups.length, 0);
});

test('unlinking a nucleus removes primary signals of detached nodes but keeps surviving edge signals', () => {
  const m = base({
    edus: [edu(1, 4, 'span'), edu(2, 4, 'evidence'), edu(3, 2, 'elaboration')],
    groups: [{ id: 4, kind: 'span', parent: null, relname: null }],
    secedges: [{ source: 2, target: 3, relname: 'evidence' }],
    signals: [
      { source: 1, type: 'dm', subtype: 'dm', tokens: [1] },
      { source: 2, type: 'dm', subtype: 'dm', tokens: [2] },
      { source: 2, target: 3, type: 'dm', subtype: 'dm', tokens: [2] },
      { source: 3, type: 'dm', subtype: 'dm', tokens: [3] }
    ]
  });
  const result = unlinkNode(m, C, 1).model;
  assert.deepEqual(result.groups, []);
  assert.equal(getNode(result, 1).parent, null);
  assert.equal(getNode(result, 2).parent, null);
  assert.equal(getNode(result, 3).parent, 2);
  assert.deepEqual(result.secedges, m.secedges);
  assert.deepEqual(result.signals, m.signals.slice(2));
  assert.equal(m.signals.length, 4);
});

test('secedges: add, reject same start, remove with signals', () => {
  const m = base();
  assert.equal(addSecedge(m, C, 1, 1).error !== undefined, true);
  const a = addSecedge(m, C, 1, 3, 'evidence').model;
  assert.equal(a.secedges.length, 1);
  const s = setSignals(a, 1, 3, [{ type: 'dm', subtype: 'dm', tokens: [2, 1] }]).model;
  assert.deepEqual(s.signals[0].tokens, [1, 2]);
  assert.equal(removeSecedge(s, 1, 3).model.signals.length, 0);
  assert.equal(removeSignalsAtToken(s, 2).model.signals.length, 0);
});

test('reducer: undo, redo, errors do not enter history', () => {
  const reduce = makeRstReducer(C);
  let st = createRstState(base());
  st = reduce(st, { type: 'attach', id: 1, parent: 2 });
  assert.ok(canUndo(st));
  st = reduce(st, { type: 'attach', id: 2, parent: 1 });
  assert.ok(st.error);
  assert.equal(st.past.length, 1);
  st = reduce(st, { type: 'undo' });
  assert.equal(getNode(st.present, 1).parent, null);
  assert.ok(canRedo(st));
  st = reduce(st, { type: 'redo' });
  assert.equal(getNode(st.present, 1).parent, 2);
});

test('edge specs: kinds, curvature of secondary edges, and dropdown options', () => {
  const { model } = load('signals');
  const c = examplesCfg('signals');
  const specs = buildEdgeSpecs(model, c, computeLayout(model, c));
  const kinds = (k) => specs.filter((s) => s.kind === k);
  assert.equal(kinds('secedge').length, model.secedges.length);
  assert.equal(specs.length, model.edus.filter((e) => e.parent !== null).length + model.groups.filter((g) => g.parent !== null).length + model.secedges.length);
  assert.ok(kinds('span').every((s) => s.relname === 'span'));
  assert.ok(new Set(specs.map((s) => s.key)).size === specs.length);

  const labelled = normalizeRstConfig({ relations: { rst: ['b-two', 'a-one'], multinuc: ['joint', 'same-unit'] }, relation_labels: { 'b-two': 'two' } });
  assert.deepEqual(relationOptions(labelled, 'rst').map((o) => o.label), ['a-one', 'two']);
  assert.ok(relationOptions(labelled, 'multinuc').some((o) => o.label === '(satellite...)' && o.value === labelled.defaultRst));
  assert.ok(!relationOptions(labelled, 'secedge').some((o) => o.value === 'same-unit'));
});

test('relation labels support mixed display names and selected colors with defaults', () => {
  const cfg = normalizeRstConfig({
    relations: { rst: ['colored', 'legacy', 'unmapped'], multinuc: ['joint'] },
    relation_labels: {
      colored: ['short', '#123456', 'rgb(23, 66, 116)'],
      legacy: 'old name',
      joint: ['joined', 'blue', 'yellow'],
      partial: ['partial', 'green']
    }
  });
  assert.deepEqual(relationOptions(cfg, 'rst'), [
    { value: 'legacy', label: 'old name' },
    { value: 'colored', label: 'short' },
    { value: 'unmapped', label: 'unmapped' }
  ]);
  assert.equal(relationLabel(cfg, 'joint'), 'joined');
  assert.deepEqual(relationStyle(cfg, 'colored'), { color: '#123456', backgroundColor: 'rgb(23, 66, 116)' });
  assert.deepEqual(relationStyle(cfg, 'joint'), { color: 'blue', backgroundColor: 'yellow' });
  assert.deepEqual(relationStyle(cfg, 'legacy'), { color: 'red', backgroundColor: 'white' });
  assert.deepEqual(relationStyle(cfg, 'unmapped'), { color: 'red', backgroundColor: 'white' });
  assert.deepEqual(relationStyle(cfg, 'partial'), { color: 'green', backgroundColor: 'white' });
  assert.deepEqual(relationStyle(cfg, 'legacy', true), { color: 'blue', backgroundColor: 'white' });
  assert.deepEqual(relationStyle(cfg, 'unmapped', true), { color: 'blue', backgroundColor: 'white' });
  assert.deepEqual(relationStyle(cfg, 'colored', true), { color: '#123456', backgroundColor: 'rgb(23, 66, 116)' });
  assert.deepEqual(relationStyle(cfg, 'partial', true), { color: 'green', backgroundColor: 'white' });
});

test('signal helpers: default signal and colour index follow the inventory order', () => {
  const cfg = normalizeRstConfig({ signal_types: { dm: ['dm', 'other'], graphical: ['colon'] } });
  assert.deepEqual(newSignal(cfg, [3]), { type: 'dm', subtype: 'dm', tokens: [3] });
  assert.equal(signalColorIndex(cfg, 'dm'), 1);
  assert.equal(signalColorIndex(cfg, 'graphical'), 2);
  assert.equal(signalColorIndex(cfg, 'unknown'), 0);
});

test('signal color overrides are optional and keyed by major type', () => {
  const cfg = normalizeRstConfig({ signal_types: { dm: ['dm'], orphan: ['orphan'], syntactic: ['relative_clause'] }, signal_colors: { dm: ' red ', syntactic: '#00ffff', orphan: null } });
  assert.deepEqual(signalColorStyle(cfg, 'dm'), { '--signal-color': 'red' });
  assert.deepEqual(signalColorStyle(cfg, 'syntactic'), { '--signal-color': '#00ffff' });
  assert.deepEqual(signalColorStyle(cfg, 'orphan'), { '--signal-color': '#0000FF' });
  assert.equal(signalColorStyle(cfg, 'other'), undefined);
  assert.equal(signalColorIndex(cfg, 'orphan'), 2);
});

test('default signal colors follow major types regardless of inventory order', () => {
  const expected = {
    dm: '#FF0000', orphan: '#0000FF', syntactic: '#00FFFF', semantic: '#00FF00',
    morphological: '#808000', numerical: '#FF00FF', reference: '#045DA1', lexical: '#FFA500',
    graphical: '#FFFF00', unsure: '#800080'
  };
  const cfg = normalizeRstConfig({ signal_types: { syntactic: [], dm: [], custom: [] } });
  assert.deepEqual(cfg.signalColors, expected);
  for (const [type, color] of Object.entries(expected)) {
    assert.deepEqual(signalColorStyle(cfg, type), { '--signal-color': color });
  }
  assert.equal(signalColorStyle(cfg, 'custom'), undefined);
  assert.equal(signalColorIndex(cfg, 'custom'), 3);
});
