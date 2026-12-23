const cardClearance = 6;
const folderClearance = 10;
const bendCost = 24;
const crossingCost = 36;
const searchLimit = 3600;
const totalSearchLimit = 72_000;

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

function axisClearance(obstacles, low, high, from, to) {
  const cache = new Map();
  return (coordinate, start, end) => {
    if (!cache.has(coordinate)) {
      cache.set(coordinate, obstacles.filter(rect => rect[low] < coordinate && rect[high] > coordinate));
    }
    const min = Math.min(start, end);
    const max = Math.max(start, end);
    return !cache.get(coordinate).some(rect => rect[from] < max && rect[to] > min);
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
  const horizontalClear = axisClearance(nearby, 'top', 'bottom', 'left', 'right');
  const verticalClear = axisClearance(nearby, 'left', 'right', 'top', 'bottom');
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
    for (const [nextColumn, nextRow, axis] of [[column - 1, row, 1], [column + 1, row, 1], [column, row - 1, 2], [column, row + 1, 2]]) {
      const x = xs[nextColumn];
      const y = ys[nextRow];
      if (x === undefined || y === undefined) continue;
      const clear = axis === 1 ? horizontalClear(y, current.x, x) : verticalClear(x, current.y, y);
      if (!clear) continue;
      const length = Math.abs(x - current.x) + Math.abs(y - current.y);
      const cost = length + (previousAxis && previousAxis !== axis ? bendCost : 0) + lineCost(current, { x, y }, crossings);
      const next = keyOf(nextColumn, nextRow, axis);
      const sum = distance + cost;
      if (sum >= (distances.get(next) ?? Infinity)) continue;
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

// Coordinates are in graph space, using the same top-left positions as the rendered nodes.
export function routeGraphEdges(cards, folders, edges, dotOffset) {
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
  const routes = new Map();
  const lines = [];
  const blocked = [];
  const budget = { remaining: totalSearchLimit };

  function* cardObstacles(groupId, from, to, includeEndpointLabels) {
    for (const card of members.get(groupId) ?? []) {
      if (card !== from && card !== to) yield card.bounds;
      else if (includeEndpointLabels) yield card.label;
    }
  }

  function* obstaclesFor(from, to, includeEndpointLabels = false) {
    yield* cardObstacles(null, from, to, includeEndpointLabels);
    for (const [groupId, group] of groups) {
      if (groupId === from.parentId || groupId === to.parentId) {
        yield group.heading;
        yield* cardObstacles(groupId, from, to, includeEndpointLabels);
      } else {
        // The entire folder already covers its cards. Their individual bounds
        // would only add redundant waypoint coordinates to the search.
        yield group.bounds;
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
    for (const rect of obstaclesFor(from, to)) {
      if (intersectsInterior(first, last, direct, rect)) obstruction = obstruction ? enclosingBounds(obstruction, rect) : rect;
    }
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
    const obstacles = [...obstaclesFor(from, to, true)];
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
