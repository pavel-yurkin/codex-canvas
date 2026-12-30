const cardClearance = 6;
const folderClearance = 10;
const bendCost = 24;
const crossingCost = 36;
const searchLimit = 3600;
const totalSearchLimit = 72_000;
const maxCachedCandidates = 32_768;
const leafSize = 16;

function rectangle(x, y, width, height, padding = 0) {
  return { left: x - padding, top: y - padding, right: x + width + padding, bottom: y + height + padding };
}

function segmentBounds(a, b) {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

function intersects(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

function intersectsInterior(a, b, bounds, rect) {
  if (!intersects(bounds, rect)) return false;
  // Clip against both axes. Contact with an inflated rectangle's boundary is allowed.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (!dx && (a.x <= rect.left || a.x >= rect.right)) return false;
  if (!dy && (a.y <= rect.top || a.y >= rect.bottom)) return false;
  const firstX = dx && (rect.left - a.x) / dx;
  const lastX = dx && (rect.right - a.x) / dx;
  const firstY = dy && (rect.top - a.y) / dy;
  const lastY = dy && (rect.bottom - a.y) / dy;
  return Math.max(0, dx ? Math.min(firstX, lastX) : 0, dy ? Math.min(firstY, lastY) : 0)
    < Math.min(1, dx ? Math.max(firstX, lastX) : 1, dy ? Math.max(firstY, lastY) : 1);
}

class PriorityQueue {
  items = [];

  comesFirst(a, b) {
    return a.priority < b.priority || (a.priority === b.priority && a.distance > b.distance);
  }

  push(entry) {
    let index = this.items.length;
    this.items.push(entry);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.comesFirst(entry, this.items[parent])) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = entry;
  }

  pop() {
    const first = this.items[0];
    const last = this.items.pop();
    if (!this.items.length) return first;
    let index = 0;
    while (index * 2 + 1 < this.items.length) {
      let child = index * 2 + 1;
      if (this.items[child + 1] && this.comesFirst(this.items[child + 1], this.items[child])) child++;
      if (!this.comesFirst(this.items[child], last)) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = last;
    return first;
  }
}

function axisCoordinates(start, end, lower, upper, obstacles, lowKey, highKey) {
  const coordinates = new Set([start, end, lower, upper]);
  for (const obstacle of obstacles) {
    if (obstacle[lowKey] > lower && obstacle[lowKey] < upper) coordinates.add(obstacle[lowKey]);
    if (obstacle[highKey] > lower && obstacle[highKey] < upper) coordinates.add(obstacle[highKey]);
  }
  return [...coordinates].sort((a, b) => a - b);
}

// A large folder can contain thousands of labels. Split its bounds into
// strips so each new row or column only scans obstacles in the same strip.
function obstacleStrips(obstacles, bounds, horizontal) {
  const count = 32;
  const origin = horizontal ? bounds.top : bounds.left;
  const span = (horizontal ? bounds.bottom : bounds.right) - origin;
  if (obstacles.length < 128 || span <= 0) return () => obstacles;
  const bucket = value => Math.max(0, Math.min(count - 1, Math.floor((value - origin) * count / span)));
  const strips = Array.from({ length: count }, () => []);
  for (const rect of obstacles) {
    const first = bucket(horizontal ? rect.top : rect.left);
    const last = bucket(horizontal ? rect.bottom : rect.right);
    for (let i = first; i <= last; i++) strips[i].push(rect);
  }
  return coordinate => strips[bucket(coordinate)];
}

function axisCandidates(obstacles, lines, horizontal, bounds) {
  const strip = obstacleStrips(obstacles, bounds, horizontal);
  const cache = new Map();
  let cached = 0;
  return (coordinate, start, end) => {
    let entry = cache.get(coordinate);
    if (!entry) {
      // A route may run along the edge of a padded obstacle, while lines along
      // that same edge still contribute to the cost of sharing a corridor.
      const blocked = horizontal
        ? strip(coordinate).filter(rect => rect.top < coordinate && rect.bottom > coordinate)
        : strip(coordinate).filter(rect => rect.left < coordinate && rect.right > coordinate);
      const crossings = horizontal
        ? lines.filter(line => line.bounds.top <= coordinate && line.bounds.bottom >= coordinate)
        : lines.filter(line => line.bounds.left <= coordinate && line.bounds.right >= coordinate);
      entry = { blocked, crossings };
      // Very long lines may span most coordinates. Bound retained references
      // per axis without limiting the number of lines considered for a step.
      const size = blocked.length + crossings.length;
      if (cached + size <= maxCachedCandidates) {
        cache.set(coordinate, entry);
        cached += size;
      }
    }
    const min = Math.min(start, end);
    const max = Math.max(start, end);
    const blocked = horizontal
      ? entry.blocked.some(rect => rect.left < max && rect.right > min)
      : entry.blocked.some(rect => rect.top < max && rect.bottom > min);
    return blocked ? null : entry.crossings;
  };
}

function lineCost(a, b, lines) {
  const box = segmentBounds(a, b);
  const horizontal = a.y === b.y;
  let cost = 0;
  for (const line of lines) {
    if (!intersects(box, line.bounds)) continue;
    const { start, end } = line;
    const delta = horizontal ? end.y - start.y : end.x - start.x;
    if (delta === 0) {
      // Parallel segments with intersecting bounds lie on the same row or column.
      cost += horizontal
        ? Math.min(box.right, line.bounds.right) - Math.max(box.left, line.bounds.left)
        : Math.min(box.bottom, line.bounds.bottom) - Math.max(box.top, line.bounds.top);
      continue;
    }
    const fraction = (horizontal ? a.y - start.y : a.x - start.x) / delta;
    if (fraction <= 0 || fraction >= 1) continue;
    const crossing = horizontal ? start.x + (end.x - start.x) * fraction : start.y + (end.y - start.y) * fraction;
    const from = horizontal ? a.x : a.y;
    const to = horizontal ? b.x : b.y;
    const step = (crossing - from) / (to - from);
    if (step > 0 && step <= 1) cost += crossingCost;
  }
  return cost;
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    const previous = result.at(-1);
    const earlier = result.at(-2);
    if (earlier && ((earlier.x === previous.x && previous.x === point.x)
      || (earlier.y === previous.y && previous.y === point.y))) result.pop();
    result.push(point);
  }
  return result;
}

function findRoute(first, last, bounds, obstacles, lines, budget) {
  const nearby = obstacles.filter(rect => intersects(bounds, rect));
  const crossings = lines.filter(line => intersects(bounds, line.bounds));
  const xs = axisCoordinates(first.x, last.x, bounds.left, bounds.right, nearby, 'left', 'right');
  const ys = axisCoordinates(first.y, last.y, bounds.top, bounds.bottom, nearby, 'top', 'bottom');
  const horizontalLines = axisCandidates(nearby, crossings, true, bounds);
  const verticalLines = axisCandidates(nearby, crossings, false, bounds);
  const keyOf = (column, row, axis) => (row * xs.length + column) * 3 + axis;
  const pointOf = key => {
    const index = Math.floor(key / 3);
    return { x: xs[index % xs.length], y: ys[Math.floor(index / xs.length)] };
  };
  const estimate = (x, y, axis = 0) => {
    const dx = Math.abs(x - last.x);
    const dy = Math.abs(y - last.y);
    const turn = (dx > 0 && dy > 0) || (dx > 0 && axis === 2) || (dy > 0 && axis === 1);
    return dx + dy + (turn ? bendCost : 0);
  };
  const start = keyOf(xs.indexOf(first.x), ys.indexOf(first.y), 0);
  const queue = new PriorityQueue();
  const distances = new Map([[start, 0]]);
  const parents = new Map();
  queue.push({ key: start, distance: 0, priority: estimate(first.x, first.y) });

  for (let steps = 0; budget.remaining > 0 && steps < searchLimit; steps++) {
    const entry = queue.pop();
    if (!entry) break;
    const { key, distance } = entry;
    if (distances.get(key) !== distance) continue;
    budget.remaining--;
    const current = pointOf(key);
    if (current.x === last.x && current.y === last.y) {
      const path = [current];
      for (let parent = parents.get(key); parent !== undefined; parent = parents.get(parent)) {
        path.push(pointOf(parent));
      }
      return simplify(path.reverse());
    }

    const index = Math.floor(key / 3);
    const column = index % xs.length;
    const row = Math.floor(index / xs.length);
    const previousAxis = key % 3;
    // Visit left, right, up and down in that order to preserve tie breaking.
    for (let direction = 0; direction < 4; direction++) {
      const axis = direction < 2 ? 1 : 2;
      const step = direction % 2 === 0 ? -1 : 1;
      const nextColumn = axis === 1 ? column + step : column;
      const nextRow = axis === 2 ? row + step : row;
      const x = xs[nextColumn];
      const y = ys[nextRow];
      if (x === undefined || y === undefined) continue;
      const length = Math.abs(x - current.x) + Math.abs(y - current.y);
      const base = length + (previousAxis && previousAxis !== axis ? bendCost : 0);
      const next = keyOf(nextColumn, nextRow, axis);
      const best = distances.get(next) ?? Infinity;
      // Crossings only add cost. Avoid scanning obstacles for a step that
      // cannot improve the best known route even in an empty corridor.
      if (distance + base >= best) continue;
      const candidates = axis === 1 ? horizontalLines(y, current.x, x) : verticalLines(x, current.y, y);
      if (!candidates) continue;
      const sum = distance + (base + lineCost(current, { x, y }, candidates));
      if (sum >= best) continue;
      distances.set(next, sum);
      parents.set(next, key);
      queue.push({ key: next, distance: sum, priority: sum + estimate(x, y, axis) });
    }
  }
  return null;
}

function expand(bounds, padding) {
  return {
    left: bounds.left - padding, top: bounds.top - padding,
    right: bounds.right + padding, bottom: bounds.bottom + padding,
  };
}

function enclosingBounds(bounds, rect) {
  return {
    left: Math.min(bounds.left, rect.left), top: Math.min(bounds.top, rect.top),
    right: Math.max(bounds.right, rect.right), bottom: Math.max(bounds.bottom, rect.bottom),
  };
}

// Build a small bounding-box tree per folder. A direct segment can skip
// whole subtrees. For a detour, every card is still a possible waypoint.
function cardTree(cards) {
  if (cards.length <= leafSize) return { cards };
  const bounds = cards.reduce((box, card) => enclosingBounds(box, card.bounds), cards[0].bounds);
  const axis = bounds.right - bounds.left >= bounds.bottom - bounds.top ? 'x' : 'y';
  cards.sort((a, b) => a[axis] - b[axis]);
  const middle = Math.floor(cards.length / 2);
  return { bounds, left: cardTree(cards.slice(0, middle)), right: cardTree(cards.slice(middle)) };
}

// Coordinates are in graph space, using the same top-left positions as the rendered nodes.
export function routeGraphEdges(cards, folders, edges, dotOffset) {
  if (edges.length === 0) return new Map();
  const byId = new Map(cards.map(card => [card.id, {
    ...card,
    point: { x: card.x + card.width / 2, y: card.y + dotOffset },
    bounds: rectangle(card.x, card.y, card.width, card.height, cardClearance),
    label: rectangle(card.x, card.y + dotOffset * 2, card.width, card.height - dotOffset * 2, cardClearance),
  }]));
  const groups = new Map(folders.map(folder => [folder.id, {
    bounds: rectangle(folder.x, folder.y, folder.width, folder.height, folderClearance),
    interior: rectangle(folder.x, folder.y, folder.width, folder.height, -3),
    heading: rectangle(folder.x + 7, folder.y + 5, folder.width - 14, 42, cardClearance),
  }]));
  const members = new Map();
  for (const card of byId.values()) {
    const parent = groups.has(card.parentId) ? card.parentId : null;
    if (!members.has(parent)) members.set(parent, []);
    members.get(parent).push(card);
  }
  for (const [id, items] of members) {
    // A few connections cost less to scan directly than to sort into a tree.
    members.set(id, edges.length <= leafSize ? { cards: items } : cardTree(items));
  }
  const routes = new Map();
  const lines = [];
  const blocked = [];
  const budget = { remaining: totalSearchLimit };

  function visitObstacles(from, to, direct, visit) {
    function visitCards(tree) {
      if (!tree) return;
      if (!tree.cards) {
        if (direct && !intersectsInterior(from.point, to.point, direct, tree.bounds)) return;
        visitCards(tree.left);
        visitCards(tree.right);
        return;
      }
      for (const card of tree.cards) {
        if (card !== from && card !== to) visit(card.bounds);
        else if (!direct) visit(card.label);
      }
    }

    visitCards(members.get(null));
    for (const [groupId, group] of groups) {
      if (groupId === from.parentId || groupId === to.parentId) {
        visit(group.heading);
        visitCards(members.get(groupId));
      } else {
        // Unrelated folders cover their cards and need no extra waypoints.
        visit(group.bounds);
      }
    }
  }

  function remember(id, points) {
    routes.set(id, points);
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1];
      const end = points[i];
      lines.push({ start, end, bounds: segmentBounds(start, end) });
    }
  }

  // Register unobstructed connections first, so detours account for those crossings.
  for (const { id, source, target } of edges) {
    const from = byId.get(source);
    const to = byId.get(target);
    if (!from || !to) continue;
    const first = from.point;
    const last = to.point;
    const direct = segmentBounds(first, last);
    let obstruction = null;
    visitObstacles(from, to, direct, rect => {
      if (intersectsInterior(first, last, direct, rect)) obstruction = obstruction ? enclosingBounds(obstruction, rect) : rect;
    });
    if (obstruction) blocked.push({ id, from, to, obstruction });
    else remember(id, [first, last]);
  }

  for (const { id, from, to, obstruction } of blocked) {
    const first = from.point;
    const last = to.point;
    if (budget.remaining <= 0) {
      routes.set(id, [first, last]);
      continue;
    }
    const obstacles = [];
    visitObstacles(from, to, null, rect => obstacles.push(rect));
    const room = from.parentId === to.parentId ? groups.get(from.parentId)?.interior : null;
    const local = room ?? expand(segmentBounds(first, last), 64);
    const wider = expand(enclosingBounds(local, obstruction), 56);
    const points = findRoute(first, last, local, obstacles, lines, budget)
      ?? (budget.remaining > 0 ? findRoute(first, last, wider, obstacles, lines, budget) : null);
    remember(id, points ?? [first, last]);
  }
  return routes;
}

export function roundedGraphPath(points) {
  const first = points[0];
  const last = points.at(-1);
  let path = `M ${first.x},${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1];
    const point = points[i];
    const after = points[i + 1];
    const radius = Math.min(6, Math.hypot(point.x - before.x, point.y - before.y) / 2,
      Math.hypot(after.x - point.x, after.y - point.y) / 2);
    const entry = `${point.x + Math.sign(before.x - point.x) * radius},${point.y + Math.sign(before.y - point.y) * radius}`;
    const exit = `${point.x + Math.sign(after.x - point.x) * radius},${point.y + Math.sign(after.y - point.y) * radius}`;
    path += ` L ${entry} Q ${point.x},${point.y} ${exit}`;
  }
  return path + ` L ${last.x},${last.y}`;
}

// Keep worker messages small. Straight segments are drawn from live card
// coordinates even while an obstacle search is still running.
export function graphDetours({ cards, frames, links, dotOffset }) {
  const detours = new Map();
  for (const [id, points] of routeGraphEdges(cards, frames, links, dotOffset)) {
    if (points.length > 2) detours.set(id, { first: points[0], last: points.at(-1), path: roundedGraphPath(points) });
  }
  return detours;
}
