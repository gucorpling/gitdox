import { serializeSocialCalc as serializeSeg } from './segmenter-io.js';
import { normalizeRstConfig } from '../rstweb/rst-config.js';
import { nodeExtents, parseSocialCalc as parseRst, serializeSocialCalc as serializeRst } from '../rstweb/rst-io.js';
import { removeEdu } from '../rstweb/rst-model.js';

/**
 * Apply EDU edits to the current RST tree before serializing new boundaries.
 * The left EDU survives a merge; a split creates an unattached right EDU.
 */
export function serializeSegmenterEdit(parsed, boundaries, config, rstConfig) {
  const updated = serializeSeg(parsed, boundaries, config);
  if (!rstConfig || Object.keys(rstConfig).length === 0) return updated;

  // Hidden layers still need their references updated when they have configured column names.
  const treeConfig = { ...rstConfig, disable_secedge: false, use_signals: true };
  const cfg = normalizeRstConfig(treeConfig);
  const before = parsed.boundaries[cfg.edu];
  const after = boundaries[cfg.edu];
  if (!before || !after || (before.size === after.size && [...before].every((i) => after.has(i)))) return updated;

  const original = parseRst(parsed.rawLines.join('\n'), treeConfig);
  if (original.sheet.cols.edu && (original.sheet.tokens.length !== parsed.tokens.length ||
      original.sheet.tokens.some((t, i) => t.row !== parsed.tokens[i].row || t.span !== parsed.tokens[i].span))) {
    throw new Error('Cannot update the RST tree: Segmenter and RST word columns have different token boundaries.');
  }
  if (!original.sheet.cols.edu || !original.model.edus.length) {
    const annotationCols = [...original.sheet.cols.node, ...original.sheet.cols.secedge, ...original.sheet.cols.signal];
    const hasAnnotations = Object.entries(original.sheet.cells).some(([row, cells]) =>
      Number(row) > 1 && annotationCols.some((col) => cells[col]?.text.trim()));
    if (hasAnnotations) throw new Error('Cannot update the RST tree: no EDU segmentation exists for its annotations.');
    return updated;
  }
  if (original.warnings.length) {
    throw new Error(`Cannot update the RST tree: ${original.warnings.join('; ')}`);
  }
  const extents = nodeExtents(original.model);
  if (original.model.groups.some((g) => !extents.has(g.id))) {
    throw new Error('Cannot update the RST tree: a group has no descendant EDU.');
  }

  let model = original.model;
  const removed = [...before].filter((start) => !after.has(start)).sort((a, b) => b - a);
  for (const start of removed) {
    const index = model.edus.findIndex((e) => e.start === start);
    if (index <= 0) throw new Error(`Cannot merge RST EDU at token ${start + 1}.`);
    const { id, end } = model.edus[index];
    const result = removeEdu(model, cfg, id);
    if (result.error) throw new Error(result.error);
    model = result.model;
    const edus = [...model.edus];
    edus[index - 1] = { ...edus[index - 1], end };
    model = { ...model, edus };
  }

  const added = [...after].filter((start) => !before.has(start)).sort((a, b) => a - b);
  let nextId = Math.max(0, ...model.edus.map((e) => e.id), ...model.groups.map((g) => g.id)) + 1;
  for (const start of added) {
    const index = model.edus.findIndex((e) => e.start < start && start < e.end);
    if (index < 0) throw new Error(`Cannot split RST EDU at token ${start + 1}.`);
    const left = model.edus[index];
    const edus = [...model.edus];
    edus.splice(index, 1, { ...left, end: start }, { id: nextId++, start, end: left.end, parent: null, relname: null });
    model = { ...model, edus };
  }

  const ids = new Map();
  model.edus.forEach((e, i) => ids.set(e.id, i + 1));
  model.groups.slice().sort((a, b) => a.id - b.id).forEach((g, i) => ids.set(g.id, model.edus.length + i + 1));
  const remapNode = (node) => ({ ...node, id: ids.get(node.id), parent: node.parent === null ? null : ids.get(node.parent) });
  model = {
    edus: model.edus.map(remapNode),
    groups: model.groups.map(remapNode),
    secedges: model.secedges.map((e) => ({ ...e, source: ids.get(e.source), target: ids.get(e.target) })),
    signals: model.signals.map((s) => ({
      ...s, source: ids.get(s.source), ...(s.target === undefined ? {} : { target: ids.get(s.target) })
    }))
  };
  return serializeRst(parseRst(updated, treeConfig).sheet, model, treeConfig);
}
