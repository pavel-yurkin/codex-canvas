import assert from 'node:assert/strict';
import test from 'node:test';
import { roundedGraphPath, routeGraphEdges } from '../src/graph-routing.js';

const dotOffset = 14;
const card = (id, x, y, parentId) => ({ id, parentId, x, y, width: 120, height: 48 });
const folder = (id, x, y, width, height) => ({ id, x, y, width, height });
const link = (id, source, target) => ({ id, source, target });

function assertAvoids(points, obstacle) {
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    assert.ok(a.x === b.x || a.y === b.y, 'detours consist of horizontal and vertical segments');
    assert.ok(Math.max(a.x, b.x) <= obstacle.x || Math.min(a.x, b.x) >= obstacle.x + obstacle.width
      || Math.max(a.y, b.y) <= obstacle.y || Math.min(a.y, b.y) >= obstacle.y + obstacle.height,
    `segment ${JSON.stringify([a, b])} crosses ${obstacle.id}`);
  }
}

test('a clear connection stays straight', () => {
  const cards = [card('a', 0, 80), card('b', 540, 255)];
  const route = routeGraphEdges(cards, [], [link('edge', 'a', 'b')], dotOffset).get('edge');
  assert.deepEqual(route, [{ x: 60, y: 94 }, { x: 600, y: 269 }]);
  assert.equal(roundedGraphPath(route), 'M 60,94 L 600,269');
});

test('inter-folder detours avoid intervening frames and keep their endpoints', () => {
  const frames = [
    folder('left', 0, 0, 220, 210),
    folder('middle', 310, 45, 280, 190),
    folder('right', 645, 0, 220, 210),
    folder('end', 915, 0, 220, 210),
  ];
  const cards = [card('a', 45, 90, 'left'), card('b', 705, 90, 'right'), card('c', 960, 90, 'end')];
  const routes = routeGraphEdges(cards, frames, [link('short', 'a', 'b'), link('long', 'a', 'c')], dotOffset);
  const short = routes.get('short');
  const long = routes.get('long');
  assert.ok(short.length > 2 && long.length > 2);
  assert.deepEqual(short[0], { x: 105, y: 104 });
  assert.deepEqual(short.at(-1), { x: 765, y: 104 });
  assertAvoids(short, frames[1]);
  assertAvoids(long, frames[1]);
  assertAvoids(long, frames[2]);
  assert.match(roundedGraphPath(long), / Q /u);
});

test('within a folder, a connection can route around a card and its label', () => {
  const group = folder('f', 0, 0, 600, 230);
  const obstacle = card('obstacle', 220, 70, 'f');
  const cards = [card('a', 15, 95, 'f'), card('b', 425, 95, 'f'), obstacle];
  const edges = [link('edge', 'a', 'b')];
  const path = routeGraphEdges(cards, [group], edges, dotOffset).get('edge');
  assert.ok(path.length > 2);
  assertAvoids(path, obstacle);
  assert.ok(path.every(({ x, y }) => x > 0 && x < group.width && y > 0 && y < group.height));

  const moved = routeGraphEdges([cards[0], cards[1], { ...obstacle, y: 168 }], [group], edges, dotOffset).get('edge');
  assert.deepEqual(moved, [path[0], path.at(-1)]);
});

test('a detour avoids sharing a corridor with an existing straight connection', () => {
  const obstacle = folder('middle', 250, 65, 150, 100);
  const cards = [card('a', 0, 101), card('b', 640, 101), card('c', -200, 41), card('d', 1000, 41)];
  const routes = routeGraphEdges(cards, [obstacle], [link('detour', 'a', 'b'), link('straight', 'c', 'd')], dotOffset);
  const detour = routes.get('detour');
  assert.equal(routes.get('straight').length, 2);
  assert.ok(detour.length > 2);
  assert.ok(detour.some(point => point.y >= obstacle.y + obstacle.height));
  assertAvoids(detour, obstacle);
});

test('manually overlapping boxes still display the connection', () => {
  const group = folder('overlap', 0, 0, 220, 210);
  const cards = [card('a', 50, 90), card('b', 320, 90)];
  const route = routeGraphEdges(cards, [group], [link('edge', 'a', 'b')], dotOffset).get('edge');
  assert.deepEqual(route, [{ x: 110, y: 104 }, { x: 380, y: 104 }]);
});
