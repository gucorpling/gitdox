/*
* @file Segmenter: discourse unit / sentence segmentation editor over SocialCalc layers
*/

import React, { useState, useMemo, useCallback } from 'react';
import { parseSocialCalc, normalizeLayers, isNesting } from './segmenter/segmenter-io';
import { serializeSegmenterEdit } from './segmenter/rst-segmentation';
import { normalizeFontFamily } from '../appShared';
import { checkSegmenterConflict } from './rstweb/rst-config';
import './segmenter/segmenter.css';

const toCssLength = (v) => (typeof v === 'number' ? `${v}px` : typeof v === 'string' && v.trim() ? v.trim() : undefined);

const buildModel = (value, config) => {
  try {
    const parsed = parseSocialCalc(value, config);
    return { parsed, boundaries: parsed.boundaries, error: null };
  } catch (err) {
    return { parsed: null, boundaries: null, error: err.message };
  }
};

export default function Segmenter({ value, config, rstConfig, onChange, fontFamily, className = '' }) {
  const layers = useMemo(() => normalizeLayers(config), [config]);
  const nesting = isNesting(config);
  const defaultLayer = layers.find((l) => l.name === config?.default_layer)?.name ?? layers[0]?.name;
  const [lastEmitted, setLastEmitted] = useState(null);
  const [model, setModel] = useState(() => buildModel(value, config));
  const [editError, setEditError] = useState(null);
  const [activeLayerChoice, setActiveLayer] = useState(defaultLayer);
  const [syncedSource, setSyncedSource] = useState({ value, config });
  const activeLayer = layers.some((l) => l.name === activeLayerChoice) ? activeLayerChoice : defaultLayer;

  // Re-parse if the document or config changes from outside (but not for our own emitted changes)
  if (syncedSource.value !== value || syncedSource.config !== config) {
    setSyncedSource({ value, config });
    if (syncedSource.config !== config) setActiveLayer(defaultLayer);
    if (value !== lastEmitted || syncedSource.config !== config) {
      setModel(buildModel(value, config));
      setEditError(null);
    }
  }

  const { parsed, boundaries, error: parseError } = model;
  const conflict = useMemo(() => checkSegmenterConflict(rstConfig, config), [rstConfig, config]);
  const error = conflict || parseError;

  const toggleBoundary = useCallback((layerName, tokenIndex) => {
    if (tokenIndex === 0) return; // The start of the document is always an implicit boundary
    const start = layers.findIndex((l) => l.name === layerName);
    if (start < 0 || !layers[start].editable) return;

    const next = { ...boundaries };
    if (boundaries[layerName].has(tokenIndex)) {
      next[layerName] = new Set(boundaries[layerName]);
      next[layerName].delete(tokenIndex);
    } else {
      // In nesting mode a break also starts a segment in every smaller layer
      const affected = nesting ? layers.slice(start) : [layers[start]];
      const blocked = affected.find((layer) => !layer.editable && !boundaries[layer.name].has(tokenIndex));
      if (blocked) {
        setEditError(`Cannot add ${layerName} break: nested layer "${blocked.name}" is display-only.`);
        return;
      }
      affected.forEach(({ name }) => {
        next[name] = new Set(boundaries[name]);
        next[name].add(tokenIndex);
      });
    }

    let updated;
    try {
      updated = serializeSegmenterEdit(parsed, next, config, rstConfig);
      const nextModel = buildModel(updated, config);
      if (nextModel.error) throw new Error(nextModel.error);
      setModel(nextModel);
      setEditError(null);
      setLastEmitted(updated);
    } catch (err) {
      setEditError(err.message);
      return;
    }
    onChange?.(updated);
  }, [boundaries, parsed, config, rstConfig, onChange, layers, nesting]);

  if (layers.length === 0) {
    return <div className="segmenter-container">No segmentation layers are configured (segmenter.layers).</div>;
  }

  if (error) {
    return <div className="segmenter-container segmenter-error" role="alert">{error}</div>;
  }

  const style = {
    fontFamily: normalizeFontFamily(config?.font) || fontFamily || undefined,
    fontSize: toCssLength(config?.font_size),
    '--seg-line-height': config?.line_spacing ?? undefined,
    '--seg-word-spacing': toCssLength(config?.word_spacing)
  };
  const activeLayerConfig = layers.find((l) => l.name === activeLayer);

  return (
    <div className={`segmenter-container ${className}`} style={style}>
      {editError && <div className="segmenter-error" role="alert">{editError}</div>}
      <div className="segmenter-controls">
        <h3>Segmentation layer:</h3>
        {layers.map(({ name, separator, color, editable }) => (
          <label key={name} className={`layer-toggle${editable ? '' : ' layer-toggle-disabled'}`}>
            <input
              type="radio"
              name="activeLayer"
              value={name}
              checked={activeLayer === name}
              disabled={!editable}
              onChange={() => setActiveLayer(name)}
            />
            {' '}{name} <span style={{ color }}>{separator}</span>
          </label>
        ))}
      </div>

      <div className="canvas">
        {parsed.tokens.map((token, i) => (
          <React.Fragment key={token.row}>
            {i > 0 && (
              <BoundaryStack
                layers={layers}
                boundaries={boundaries}
                tokenIndex={i}
                nesting={nesting}
                activeLayer={activeLayer}
                activeLayerConfig={activeLayerConfig}
                onToggle={toggleBoundary}
              />
            )}
            <span className="token">{token.text}</span>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

function BoundaryStack({ layers, boundaries, tokenIndex, nesting, activeLayer, activeLayerConfig, onToggle }) {
  const hasActiveBoundary = boundaries[activeLayer]?.has(tokenIndex);
  let present = layers.filter(({ name }) => boundaries[name]?.has(tokenIndex));
  // Nested breaks are implied by the largest layer starting here, so only that marker is shown
  if (nesting) present = present.slice(0, 1);

  return (
    <div className="boundary-stack">
      {present.map(({ name, separator, color }) => {
        const isActive = name === activeLayer && activeLayerConfig?.editable;
        return (
          <span
            key={name}
            className={`boundary-marker ${isActive ? 'active-marker' : ''}`}
            style={{ color }}
            onClick={() => isActive && onToggle(name, tokenIndex)}
            title={isActive ? `Remove ${name} break` : name}
          >
            {separator}
          </span>
        );
      })}

      {!hasActiveBoundary && activeLayerConfig?.editable && (
        <span
          className="insertion-point"
          style={{ color: activeLayerConfig.color }}
          onClick={() => onToggle(activeLayer, tokenIndex)}
          title={`Add ${activeLayer} break`}
        >
          {activeLayerConfig.separator}
        </span>
      )}
    </div>
  );
}
