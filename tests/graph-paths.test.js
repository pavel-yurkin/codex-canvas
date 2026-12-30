import assert from 'node:assert/strict';
import test from 'node:test';
import { graphPaths } from '../src/graph-paths.js';
import { graphDetours } from '../src/graph-routing.js';

const points = new Map([
  ['a', { x: 0, y: 0 }], ['b', { x: 100, y: 30 }],
  ['c', { x: 400, y: 0 }], ['d', { x: 600, y: 70 }],
]);
const links = [
  { id: '1', source: 'a', target: 'b' },
  { id: '2', source: 'b', target: 'c' },
  { id: '3', source: 'c', target: 'd' },
];

test('groups paths by visible color and ignores links to missing endpoints', () => {
  const edges = [...links, { id: 'missing', source: 'a', target: 'unknown' },
    { id: '4', source: 'd', target: 'a', color: '1' },
    { id: '5', source: 'd', target: 'b', color: '#fb9299' }];
  const groups = graphPaths(edges, points, null, null, null);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].path, 'M0,0L100,30M100,30L400,0M400,0L600,70');
  assert.equal(groups[1].tint, '#fb9299');
  assert.equal(groups[1].path, 'M600,70L0,0M600,70L100,30');
});

test('draws highlighted edges last and dims only unrelated connections', () => {
  const active = graphPaths(links, points, null, 'b', null);
  assert.equal(active.length, 2);
  assert.equal(active[0].className, 'relationship-edge-dim');
  assert.equal(active[0].path, 'M400,0L600,70');
  assert.equal(active[1].className, 'relationship-edge-active');
  assert.equal(active[1].path, 'M0,0L100,30M100,30L400,0');

  const folder = graphPaths(links, points, null, null, new Set(['a', 'b']));
  assert.deepEqual(folder.map(group => group.className),
    ['relationship-edge', 'relationship-edge-dim', 'relationship-edge-active']);
  assert.equal(folder[0].path, 'M100,30L400,0');
  assert.equal(folder[2].path, 'M0,0L100,30');
});

test('obstacle detours are used only while both endpoints are current', () => {
  const cards = Array.from(points, ([id, { x, y }]) => ({ id, x: x - 60, y: y - 14, width: 120, height: 48 }));
  cards.push({ id: 'blocker', x: 160, y: -14, width: 120, height: 48 });
  const links = [{ id: 'detour', source: 'a', target: 'c' }, { id: 'direct', source: 'c', target: 'd' }];
  const detours = graphDetours({ cards, frames: [], links, dotOffset: 14 });
  assert.equal(detours.size, 1);
  assert.match(graphPaths(links, points, detours, null, null)[0].path, / Q /u);
  const moved = new Map(points);
  moved.set('a', { x: 30, y: -100 });
  assert.equal(graphPaths(links, moved, detours, null, null)[0].path, 'M30,-100L400,0M400,0L600,70');
});
