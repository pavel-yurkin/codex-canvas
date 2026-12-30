import { canvasTint } from './canvas-colors.js';

// The graph has no interactive edges. Batch by appearance so thousands of
// references share an SVG path, while the active references stay on top.
export function graphPaths(links, points, detours, activeId, members) {
  const paths = new Map();
  for (const { id, source, target, color } of links) {
    const first = points.get(source);
    const last = points.get(target);
    if (!first || !last) continue;
    const active = source === activeId || target === activeId || (members?.has(source) && members.has(target));
    const dim = activeId !== null || (members && !members.has(source) && !members.has(target));
    const className = active ? 'relationship-edge-active' : dim ? 'relationship-edge-dim' : 'relationship-edge';
    const tint = canvasTint(color);
    const key = className + (tint ?? '');
    let group = paths.get(key);
    if (!group) {
      group = { key, className, tint, active: Boolean(active), path: '' };
      paths.set(key, group);
    }
    const route = detours?.get(id);
    // Keep moving endpoints attached until a new obstacle route is ready.
    const matches = route && Math.abs(first.x - route.first.x) < 0.01 && Math.abs(first.y - route.first.y) < 0.01
      && Math.abs(last.x - route.last.x) < 0.01 && Math.abs(last.y - route.last.y) < 0.01;
    group.path += matches ? route.path : `M${first.x},${first.y}L${last.x},${last.y}`;
  }
  return [...paths.values()].sort((a, b) => a.active - b.active);
}
