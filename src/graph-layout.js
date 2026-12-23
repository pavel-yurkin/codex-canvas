const graphKinds = new Set(['chat', 'sticky', 'image', 'markdown', 'folder', 'file']);
const ringSpacing = 160;
const minimumSpacing = 132;
const relaxationBudget = 360_000;
const folderGap = 72;
const folderMinimumWidth = 208;
const cardSideClearance = 84;
const cardTopClearance = 82;
const cardBottomClearance = 50;

function visitComponent(start, adjacency, visited) {
  const queue = [start];
  visited.add(start);
  for (let index = 0; index < queue.length; index += 1) {
    for (const neighbor of adjacency.get(queue[index])) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      queue.push(neighbor);
    }
  }
  return queue;
}

function seedPositions(count) {
  const points = [{ x: 0, y: 0 }];
  for (let ring = 1; points.length < count; ring += 1) {
    const radius = ring * ringSpacing;
    const size = Math.min(ring * 6, count - points.length);
    for (let index = 0; index < size; index += 1) {
      const angle = ring * 2.4 + (index * 2 * Math.PI) / Math.max(3, size);
      points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }
  }
  return points;
}

function relaxPositions(points, links, passes) {
  const count = points.length;
  const deltaX = new Float64Array(count);
  const deltaY = new Float64Array(count);
  for (let pass = 0; pass < passes; pass += 1) {
    deltaX.fill(0);
    deltaY.fill(0);
    for (let first = 0; first < count; first += 1) {
      for (let second = first + 1; second < count; second += 1) {
        const x = points[second].x - points[first].x;
        const y = points[second].y - points[first].y;
        const distance = Math.hypot(x, y);
        const linked = links[first].has(second);
        if (distance >= ringSpacing && !linked) continue;

        const strength = distance < ringSpacing ? 0.18 : 0.045;
        const force = (distance - ringSpacing) * strength / Math.max(distance, 1);
        deltaX[first] += x * force;
        deltaY[first] += y * force;
        deltaX[second] -= x * force;
        deltaY[second] -= y * force;
      }
    }
    for (let index = 0; index < count; index += 1) {
      const point = points[index];
      point.x += Math.max(-18, Math.min(18, deltaX[index]));
      point.y += Math.max(-18, Math.min(18, deltaY[index]));
    }
  }

  let closest = minimumSpacing;
  for (let first = 0; first < count; first += 1) {
    for (let second = first + 1; second < count; second += 1) {
      closest = Math.min(closest, Math.hypot(
        points[first].x - points[second].x,
        points[first].y - points[second].y,
      ));
    }
  }
  const scale = minimumSpacing / Math.max(closest, 1);
  for (const point of points) {
    point.x *= scale;
    point.y *= scale;
  }
}

function componentBounds(points) {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { left, top, width: right - left, height: bottom - top };
}

function packGroups(groups, gap) {
  const area = groups.reduce((sum, group) => sum + (group.width + gap) * (group.height + gap), 0);
  const shelfWidth = groups.reduce((width, group) => Math.max(width, group.width), Math.sqrt(area) * 1.15);
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  const packed = groups.map(group => {
    if (x > 0 && x + group.width > shelfWidth) {
      x = 0;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    const box = { ...group, x, y };
    width = Math.max(width, x + group.width);
    x += group.width + gap;
    rowHeight = Math.max(rowHeight, group.height);
    return box;
  });
  return { groups: packed, width, height: y + rowHeight };
}

function arrangeGraph(nodes, edges, gap, budget) {
  const positions = new Map();
  const ids = [...new Set(nodes.filter(node => graphKinds.has(node.kind)).map(node => node.id))].sort();
  const adjacency = new Map(ids.map(id => [id, new Set()]));
  for (const { source, target } of edges) {
    if (source === target || !adjacency.has(source) || !adjacency.has(target)) continue;
    adjacency.get(source).add(target);
    adjacency.get(target).add(source);
  }
  for (const [id, neighbors] of adjacency) {
    adjacency.set(id, [...neighbors].sort());
  }

  const visited = new Set();
  const groups = [];
  const isolated = [];
  for (const id of ids) {
    if (adjacency.get(id).length === 0) {
      isolated.push(id);
      continue;
    }
    if (visited.has(id)) continue;

    const members = visitComponent(id, adjacency, visited);
    const hub = members.reduce((best, member) => {
      const difference = adjacency.get(member).length - adjacency.get(best).length;
      return difference > 0 || (difference === 0 && member < best) ? member : best;
    });
    const ordered = visitComponent(hub, adjacency, new Set());
    const points = seedPositions(ordered.length);
    const pairs = ordered.length * (ordered.length - 1) / 2;
    const passes = Math.min(24, Math.floor(budget / pairs) - 1);
    // Keep the all-pairs relaxation bounded as the graph grows.
    if (ordered.length <= 72 && passes >= 8) {
      const index = new Map(ordered.map((member, offset) => [member, offset]));
      const links = ordered.map(member => new Set(adjacency.get(member).map(neighbor => index.get(neighbor))));
      relaxPositions(points, links, passes);
      budget -= pairs * (passes + 1);
    }
    groups.push({ ordered, points, ...componentBounds(points) });
  }

  groups.sort((a, b) => b.height - a.height || b.width - a.width);
  const packed = packGroups(groups, gap);
  for (const group of packed.groups) {
    group.points.forEach((point, index) => {
      positions.set(group.ordered[index], { x: group.x + point.x - group.left, y: group.y + point.y - group.top });
    });
  }

  const columns = Math.ceil(Math.sqrt(isolated.length * 1.4));
  const isolatedWidth = Math.max(0, (Math.min(columns, isolated.length) - 1) * ringSpacing);
  const isolatedLeft = Math.max(0, (packed.width - isolatedWidth) / 2);
  const isolatedTop = groups.length ? packed.height + gap : 0;
  isolated.forEach((id, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    positions.set(id, {
      x: isolatedLeft + (column + (row % 2) * 0.25) * ringSpacing,
      y: isolatedTop + row * 144,
    });
  });
  return positions;
}

export function graphPositions(nodes, edges) {
  return arrangeGraph(nodes, edges, 224, relaxationBudget);
}

function folderBreadcrumb(frame, frames, breadcrumbs) {
  const ancestors = new Map();
  let folder = frame;
  while (folder && !breadcrumbs.has(folder.id) && !ancestors.has(folder.id)) {
    ancestors.set(folder.id, folder);
    folder = frames.get(folder.parentId);
  }
  let breadcrumb = breadcrumbs.get(folder?.id) ?? '';
  for (const ancestor of [...ancestors.values()].reverse()) {
    breadcrumb = breadcrumb ? breadcrumb + ' / ' + ancestor.title : ancestor.title;
    breadcrumbs.set(ancestor.id, breadcrumb);
  }
  return breadcrumbs.get(frame.id);
}

export function folderGraphLayout(nodes, edges) {
  const frames = new Map(nodes.filter(node => node.kind === 'frame').map(frame => [frame.id, frame]));
  const folders = new Map();
  const cardFolders = new Map();
  for (const card of nodes) {
    if (!graphKinds.has(card.kind) || cardFolders.has(card.id)) continue;
    const frame = frames.get(card.parentId);
    const key = frame?.id ?? null;
    if (!folders.has(key)) folders.set(key, { frame, cards: [], links: [] });
    const folder = folders.get(key);
    folder.cards.push(card);
    cardFolders.set(card.id, folder);
  }
  for (const edge of edges) {
    const folder = cardFolders.get(edge.source);
    if (folder && folder === cardFolders.get(edge.target)) folder.links.push(edge);
  }

  const breadcrumbs = new Map();
  const sized = Array.from(folders.values(), ({ frame, cards, links }) => {
    const budget = Math.floor(relaxationBudget * cards.length / cardFolders.size);
    const layout = arrangeGraph(cards, links, 144, budget);
    const bounds = componentBounds(layout.values());
    return {
      id: frame?.id ?? 'root',
      title: frame?.title ?? 'Корень доски',
      path: frame ? folderBreadcrumb(frame, frames, breadcrumbs) : '',
      layout,
      bounds,
      width: Math.max(folderMinimumWidth, bounds.width + 2 * cardSideClearance),
      height: bounds.height + cardTopClearance + cardBottomClearance,
    };
  });
  sized.sort((a, b) => a.path.localeCompare(b.path, 'ru') || a.id.localeCompare(b.id));

  const positions = new Map();
  const groups = packGroups(sized, folderGap).groups.map(({ layout, bounds, ...group }) => {
    const left = group.x + (group.width - bounds.width) / 2 - bounds.left;
    const top = group.y + cardTopClearance - bounds.top;
    for (const [id, point] of layout) {
      positions.set(id, { x: left + point.x, y: top + point.y });
    }
    return { ...group, cardIds: [...layout.keys()] };
  });
  return { positions, groups };
}
