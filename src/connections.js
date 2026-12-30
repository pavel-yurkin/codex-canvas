// Only a chat on this board can be opened through a note's query link.
export function chatReference(value) {
  if (!value?.startsWith('?')) return null;
  const params = new URLSearchParams(value);
  const workspace = params.get('workspace');
  const id = params.get('node');
  return workspace && id && /^[\w-]+$/.test(workspace) && /^[\w-]+$/.test(id) ? { workspace, id } : null;
}

export function isBoardLink(value) {
  if (!value || /^(?:[a-z][a-z\d+.-]*:|[/\\]{2}|#)/i.test(value)) return false;
  return value.startsWith('?') ? Boolean(chatReference(value)) : true;
}

export function linkedFile(reference, sourcePath, nodes) {
  if (!isBoardLink(reference) || reference.startsWith('?')) return null;
  let path;
  try { path = decodeURIComponent(reference.split(/[?#]/, 1)[0]); } catch { return null; }
  const parts = path.startsWith('/') ? [] : (sourcePath ?? '').split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const target = parts.join('/').normalize('NFC');
  return nodes.find(node => ['file', 'image', 'sticky'].includes(node.kind) && node.path?.normalize('NFC') === target) ?? null;
}

const sideNames = new Set(['left', 'top', 'right', 'bottom']);
export function handleSide(handle, fallback) {
  if (handle === 'out') return 'right';
  if (handle === 'in') return 'left';
  return sideNames.has(handle) ? handle : fallback;
}

function facing(a, b) {
  const x = b.x + b.width / 2 - a.x - a.width / 2;
  const y = b.y + b.height / 2 - a.y - a.height / 2;
  if (Math.abs(x) * (a.height + b.height) >= Math.abs(y) * (a.width + b.width)) {
    return x >= 0 ? ['right', 'left'] : ['left', 'right'];
  }
  return y >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

// On a diagonal prefer a free side over sending two arrows through the same port.
function availableSide(id, preferred, a, b, edges) {
  const horizontal = preferred === 'left' || preferred === 'right';
  const alternate = horizontal ? (a.y > b.y ? 'top' : 'bottom') : (a.x > b.x ? 'left' : 'right');
  if (horizontal ? Math.max(a.y, b.y) < Math.min(a.y + a.height, b.y + b.height)
    : Math.max(a.x, b.x) < Math.min(a.x + a.width, b.x + b.width)) return preferred;
  const used = new Set();
  for (const edge of edges) {
    if (edge.source === id) used.add(handleSide(edge.sourceHandle, 'right'));
    if (edge.target === id) used.add(handleSide(edge.targetHandle, 'left'));
  }
  return used.has(preferred) && !used.has(alternate) ? alternate : preferred;
}

export function boardConnection(connection, nodes, bounds, edges = []) {
  let { source, target, sourceHandle, targetHandle } = connection;
  const a = nodes.get(source);
  const b = nodes.get(target);
  if (!a || !b || a.hidden || b.hidden || source === target || a.kind === 'workspace' || b.kind === 'workspace') return null;
  const liveChat = node => node.kind === 'chat' && !node.archived;
  // A file dragged from a chat should supply the same context as a file dragged to it.
  // Between two active chats the gesture determines which one gets the transcript.
  if ((liveChat(a) && !liveChat(b)) || (['file', 'image'].includes(a.kind) && b.kind === 'markdown')) {
    [source, target] = [target, source];
    [sourceHandle, targetHandle] = [targetHandle, sourceHandle];
  }
  const start = bounds(nodes.get(source));
  const end = bounds(nodes.get(target));
  const [from, to] = facing(start, end);
  return {
    source, target,
    sourceHandle: handleSide(sourceHandle) ?? availableSide(source, from, start, end, edges),
    targetHandle: handleSide(targetHandle) ?? availableSide(target, to, end, start, edges),
  };
}

// Determine which open notes need flushing before a board operation writes links.
// Include both ends of a reconnected edge and ignore pure label/color edits.
export function changedSources(before, after, nodes) {
  const next = new Map(after.map(edge => [edge.id, edge]));
  const sources = new Set();
  function include(edge) {
    if (nodes.get(edge.source)?.kind === 'markdown') sources.add(edge.source);
    else if (nodes.get(edge.target)?.kind === 'markdown') sources.add(edge.target);
  }
  for (const old of before) {
    const current = next.get(old.id);
    if (current?.source === old.source && current.target === old.target) next.delete(old.id);
    else include(old);
  }
  for (const edge of next.values()) include(edge);
  return sources;
}
