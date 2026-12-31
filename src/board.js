import { presentationSize, presentationExtension, maxPresentationBytes } from './presentations.js';
import { spreadsheetExtension, spreadsheetSize, maxSpreadsheetBytes } from './spreadsheets.js';
import { workspaceAPIPath } from './workspace-api.js';
import { webLinkSize } from './web-links.js';

export async function api(path, method = 'GET', body) {
  const response = await fetch(workspaceAPIPath(path), {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Ошибка соединения с сервером');
  return result;
}

function encodeFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({
      name: file.name,
      type: file.type,
      data: reader.result.slice(reader.result.indexOf(',') + 1),
    });
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.onabort = reader.onerror;
    reader.readAsDataURL(file);
  });
}

export function canvasFileKind(file) {
  if (spreadsheetExtension(file.name)) return 'spreadsheet';
  if (presentationExtension(file.name)) return 'presentation';
  if (/\.(?:md|markdown)$/i.test(file.name) || /^text\/(?:markdown|x-markdown)$/.test(file.type)) return 'markdown';
  if (/^image\/(?:png|jpeg|gif|webp|avif)$/.test(file.type) || /\.(?:png|jpe?g|gif|webp|avif)$/i.test(file.name)) return 'image';
  return null;
}

// Choose a distinct card title as well as a filename. The server still checks
// the filesystem at write time, including files added since the last sync.
export function nextMarkdownName(nodes, parent) {
  const folder = parent?.path ? parent.path + '/' : '';
  const names = new Set();
  for (const node of nodes) {
    for (const path of [node.path, node.artifactPath]) {
      if (!path?.startsWith(folder) || path.lastIndexOf('/') !== folder.length - 1) continue;
      names.add(path.slice(folder.length).toLowerCase().replace(/\.markdown$/, '.md'));
    }
  }
  let name = 'Новая заметка.md';
  for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `Новая заметка ${n}.md`;
  return name;
}

export async function importCanvasFile(file, kind, bounds) {
  if (kind === 'presentation' || kind === 'spreadsheet') {
    const limit = kind === 'presentation' ? maxPresentationBytes : maxSpreadsheetBytes;
    if (file.size > limit) throw new Error(file.name + ' превышает ' + (limit / 1024 / 1024) + ' МБ.');
    const query = new URLSearchParams({ name: file.name });
    for (const [key, value] of Object.entries(bounds)) if (value != null) query.set(key, value);
    const response = await fetch(workspaceAPIPath('/' + kind + 's?' + query), {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Не удалось импортировать файл.');
    return data;
  }
  const limit = kind === 'markdown' ? 2 : 8;
  if (file.size > limit * 1024 * 1024) {
    throw new Error(`${file.name} превышает ${limit} МБ.`);
  }
  return api('/nodes/import', 'POST', { kind, ...bounds, ...await encodeFile(file) });
}

export async function steerChat(id, turnId, text, files) {
  const images = await Promise.all(files.map(encodeFile));
  return api('/chat/' + encodeURIComponent(id) + '/steer', 'POST', { turnId, text, images });
}

export async function streamChat(id, { text, files, options }, onEvent) {
  const images = await Promise.all(files.map(encodeFile));
  const response = await fetch(workspaceAPIPath('/chat/' + encodeURIComponent(id) + '/send'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, images, ...options }),
  });
  if (!response.ok) {
    const result = await response.json();
    throw new Error(result.message || 'Не удалось отправить сообщение');
  }

  let pending = '';
  let finished = false;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'done') finished = true;
        onEvent(event);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!finished) throw new Error('Соединение прервалось. Проверь историю чата после окончания ответа.');
}

export function byDepth(nodes) {
  const index = new Map(nodes.map(node => [node.id, node]));
  function depth(node) {
    return node?.parentId ? 1 + depth(index.get(node.parentId)) : 0;
  }
  return nodes.map(node => ({ ...node, depth: depth(node) })).sort((a, b) => a.depth - b.depth);
}

export function absolutePosition(node, nodes) {
  const parent = nodes.find(item => item.id === node.parentId);
  if (!parent) return { x: node.x, y: node.y };
  const origin = absolutePosition(parent, nodes);
  return { x: origin.x + node.x, y: origin.y + node.y };
}

export function frameTargets(rankedNodes) {
  const index = new Map();
  for (const node of rankedNodes) {
    if (node.kind !== 'frame') continue;
    const parent = index.get(node.parentId);
    index.set(node.id, {
      node,
      x: (parent?.x ?? 0) + node.x,
      y: (parent?.y ?? 0) + node.y,
      ancestors: parent ? [parent.node.id, ...parent.ancestors] : [],
    });
  }
  return [...index.values()].reverse();
}

export function frameAt(point, targets, movingId) {
  return targets.find(({ node, x, y, ancestors }) =>
    node.id !== movingId && !ancestors.includes(movingId)
    && point.x >= x && point.x <= x + node.width
    && point.y >= y && point.y <= y + node.height
  )?.node;
}

export function showsChatComposer(node) {
  return node.kind === 'chat' && !node.archived && !node.deferredHistory && node.width >= 320 && node.height >= 240;
}

export function canSaveChatTranscript(node) {
  return node.kind === 'chat' && Boolean(node.threadId || node.messages?.length);
}

export function canRenameMarkdownFile(node) {
  return node?.kind === 'markdown' && Boolean(node.path && node.id) && !node.vaultNote && !node.folderOnly && !node.id.startsWith('file-');
}

export function dimensions(kind, parent) {
  if (kind === 'spreadsheet') return spreadsheetSize;
  if (kind === 'presentation') return presentationSize;
  if (kind === 'workspace') return { width: 300, height: 110 };
  if (kind === 'link') return webLinkSize;
  if (kind === 'chat') return { width: 310, height: 122 };
  if (kind === 'sticky') return { width: 224, height: 174 };
  if (kind === 'markdown') return { width: 320, height: 248 };
  if (kind === 'image') return { width: 320, height: 220 };
  if (!parent) return { width: 570, height: 384 };
  return {
    width: Math.min(344, Math.max(270, parent.width - 44)),
    height: Math.min(244, Math.max(184, parent.height - 98)),
  };
}

// Sidebar actions have no pointer position on the canvas. Start a new row
// below visible root cards, independent of coordinates inside nested frames.
export function placeAtRoot(nodes) {
  let left = Infinity;
  let bottom = -Infinity;
  for (const node of nodes) {
    if (node.parentId || node.hidden) continue;
    left = Math.min(left, node.x);
    bottom = Math.max(bottom, node.y + node.height);
  }
  return left === Infinity ? { x: 120, y: 120 } : { x: left, y: bottom + 22 };
}

export function placeInFrame(kind, parent, nodes) {
  const { width, height } = dimensions(kind, parent);
  const children = nodes.filter(node => !node.hidden && node.parentId === parent.id);
  for (let y = 55; y + height <= parent.height - 14; y += 24) {
    for (let x = 20; x + width <= parent.width - 14; x += 24) {
      if (children.every(node => (
        x + width + 15 <= node.x || node.x + node.width + 15 <= x
        || y + height + 15 <= node.y || node.y + node.height + 15 <= y
      ))) return { x, y };
    }
  }
  return { x: 20, y: Math.max(55, ...children.map(node => node.y + node.height + 18)) };
}
