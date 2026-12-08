/**
 * Custom Lucide Icons Module
 *
 * Uses lucide-react's internal `createLucideIcon` factory so every icon
 * exported here behaves identically to official Lucide icons—supporting
 * `size`, `color`, `strokeWidth`, `className`, `ref`, and accessibility props.
 *
 * Usage in dashboard component:
 * -------------------------------------------------------------------------
 * import { RstStructure } from './customIcons';
 *
 * <RstStructure className="w-4 h-4 text-indigo-500" strokeWidth={2} />
 * -------------------------------------------------------------------------
 */

import { createLucideIcon } from 'lucide-react';

/**
 * Rhetorical Structure Theory (RST) Tree Status Icon (Crisp Stem-Barb version)
 *
 * Geometry notes (24x24 Lucide grid):
 * - Top full span runs across x=2..22 at y=4
 * - Bottom nucleus (x=2..10) and satellite (x=14..22) spans sit at y=20 with a 4px gap
 * - Vertical nucleus stem at x=5 naturally forms the left side of the arrowhead V-tip
 * - Parabolic satellite-to-nucleus arc lands at (5, 19.6) with a single outer angled barb
 *   to prevent stroke buildup at 16px dashboard sizes
 */
export const RstStructure = createLucideIcon('RstStructure', [
  ['path', { d: 'M2 4H22', key: 'top-span' }],
  ['path', { d: 'M2 20H10', key: 'left-span' }],
  ['path', { d: 'M14 20H22', key: 'right-span' }],
  ['path', { d: 'M5 4V20', key: 'nucleus-stem' }],
  ['path', { d: 'M19 20C17.8 8.5 7.2 8.5 5 19.6', key: 'rst-arc' }],
  ['path', { d: 'M5 19.6L7.88 17.12', key: 'arrow-right-wing' }],
]);

// UD Syntax Tree Status Icon (root and single curve edge)
export const UdSyntax = createLucideIcon('UdSyntax', [
  ['path', { d: 'M4.8 3V19.8', key: 'root-stem' }],
  ['path', { d: 'M3.05 17.48L4.8 19.8L6.55 17.48', key: 'root-arrow' }],
  ['path', { d: 'M8.4 20C9.6 8 18.8 8 20 19.6', key: 'dep-arc' }],
  ['path', { d: 'M17.89 17.33L20 19.6L21.6 16.95', key: 'dep-arrow' }],
]);