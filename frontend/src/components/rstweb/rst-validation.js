export function rstValidationByNode(validation) {
  const rulesByNode = new Map();
  for (const result of validation?.results || []) {
    if (result?.domain !== 'rst' || !Array.isArray(result.nodes)) continue;
    for (const id of result.nodes) {
      if (!rulesByNode.has(id)) rulesByNode.set(id, new Set());
      if (typeof result.rule === 'string' && result.rule.trim()) {
        rulesByNode.get(id).add(result.rule);
      }
    }
  }
  return new Map([...rulesByNode].map(([id, rules]) => [id, [...rules].join('\n')]));
}
export function isRstValidationCurrent(validation, contentModifiedAt, isDirty) {
  return !isDirty && validation?.status === 'ready'
    && typeof validation.content_modified_at === 'number'
    && validation.content_modified_at === contentModifiedAt;
}

