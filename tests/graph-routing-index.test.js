import assert from 'node:assert/strict';
import test from 'node:test';
import { routeGraphEdges } from '../src/graph-routing.js';

const card = (id, x, y, parentId) => ({ id, parentId, x: x - 60, y: y - 14, width: 120, height: 48 });
const link = (source, target) => ({ id: source + '-' + target, source, target });
const coordinates = points => points.map(({ x, y }) => [x, y]);

test('routes across card partitions keep the same detours and straight connections', () => {
  const local = [];
  for (let i = 0; i < 32; i++) {
    if (i % 8 !== 7) local.push(link('n' + i, 'n' + (i + 1)));
  }
  const edges = [...local, link('n3', 'n59'), link('n32', 'n39'), link('n7', 'n56'), link('n0', 'n63')];
  for (const grouped of [false, true]) {
    const frames = grouped ? [{ id: 'f', x: -100, y: -100, width: 1600, height: 1350 }] : [];
    const cards = Array.from({ length: 64 }, (_, i) =>
      card('n' + i, i % 8 * 200, Math.floor(i / 8) * 160, frames[0]?.id));
    const routes = routeGraphEdges(cards, frames, edges, 14);
    for (const edge of local) assert.equal(routes.get(edge.id).length, 2);
    // Exact paths from the original full scan. Group boundaries affect which
    // equal-cost corridor wins, as do the lines registered by previous routes.
    const x = grouped ? 666 : 534;
    assert.deepEqual(coordinates(routes.get('n3-n59')), [[600, 0], [600, 8], [x, 8], [x, 1120], [600, 1120]]);
    assert.deepEqual(coordinates(routes.get('n32-n39')), [[0, 640], [0, 620], [1400, 620], [1400, 640]]);
    assert.deepEqual(coordinates(routes.get('n7-n56')), grouped
      ? [[1400, 0], [1466, 0], [1466, 1100], [0, 1100], [0, 1120]]
      : [[1400, 0], [1400, 8], [1266, 8], [1266, 1100], [0, 1100], [0, 1120]]);
    assert.deepEqual(coordinates(routes.get('n0-n63')), grouped
      ? [[0, 0], [-66, 0], [-66, 1000], [1400, 1000], [1400, 1120]]
      : [[0, 0], [0, 8], [134, 8], [134, 1000], [1400, 1000], [1400, 1120]]);
    assert.deepEqual([...routeGraphEdges(cards.toReversed(), frames, edges, 14)], [...routes]);
  }
});

test('a large folder with negative coordinates keeps the full-scan paths across strips', () => {
  const frames = [{ id: 'f', x: -1150, y: -1080, width: 2500, height: 2100 }];
  const cards = Array.from({ length: 144 }, (_, i) =>
    card('n' + i, i % 12 * 200 - 990, Math.floor(i / 12) * 160 - 916, 'f'));
  const routes = routeGraphEdges(cards, frames, [link('n0', 'n143'), link('n2', 'n134'), link('n72', 'n83')], 14);
  assert.deepEqual(coordinates(routes.get('n0-n143')),
    [[-990, -916], [-856, -916], [-856, 824], [1210, 824], [1210, 844]]);
  assert.deepEqual(coordinates(routes.get('n2-n134')), [[-590, -916], [-524, -916], [-524, 844], [-590, 844]]);
  assert.deepEqual(coordinates(routes.get('n72-n83')), [[-990, 44], [-990, 24], [1210, 24], [1210, 44]]);
});

test('a vertical segment on a clearance boundary is legal but still has a sharing cost', () => {
  const frames = [{ id: 'middle', x: 110, y: 250, width: 140, height: 150 }];
  const cards = [card('a', 180, 0), card('b', 180, 660), card('c', 100, -240), card('d', 100, 990)];
  const detour = link('a', 'b');
  const alone = routeGraphEdges(cards, frames, [detour], 14);
  assert.deepEqual(coordinates(alone.get('a-b')), [[180, 0], [100, 0], [100, 660], [180, 660]]);
  const shared = routeGraphEdges(cards, frames, [detour, link('c', 'd')], 14);
  assert.deepEqual(coordinates(shared.get('c-d')), [[100, -240], [100, 990]]);
  assert.deepEqual(coordinates(shared.get('a-b')), [[180, 0], [260, 0], [260, 660], [180, 660]]);
});
