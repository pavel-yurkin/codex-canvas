import { createHash, randomUUID } from 'node:crypto';
import {
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path, { posix } from 'node:path';
import { isCanvasColor } from '../src/canvas-colors.js';
import { canMoveCanvasCard } from '../src/canvas-placement.js';
import { presentationSize } from '../src/presentations.js';
import { spreadsheetContent } from './spreadsheets.js';
import { webLink, webLinkSize } from '../src/web-links.js';
import { workspacePageURL } from '../src/workspace-api.js';
import { planCanvasLinks } from './canvas-links.js';
import { readChatDefaults } from './chat-options.js';
import {
  decodeMarkdown, isProjectSegment, maxMarkdownBytes, presentationContent, readMarkdownFile, vaultMarkdownPath, vaultMarkdownPrefix, vaultPathKey, workspaceIdPattern,
} from './canvas-items.js';
import { chatForkPosition, containingFolder, fitFolderFrame, folderEntries, inside, overlaps, pathKey, placeFolderEntries, portablePath } from './folder-layout.js';

export const stateFileName = '.codex-canvas.json';
const geometryKeys = ['x', 'y', 'width', 'height'];
const archiveDirectory = 'chat_archive';
const oldArtifactSuffix = ' — итог';
const previousArtifactSuffix = ' — прежний итог';
const itemDefaults = new Map([
  ['frame', { title: 'Новая рамка', width: 520, height: 340 }],
  ['chat', { title: 'Новый чат', width: 260, height: 150 }],
  ['sticky', { title: 'Стикер', width: 224, height: 174 }],
  ['markdown', { title: 'Заметка', width: 320, height: 248 }],
  ['image', { title: 'Изображение', width: 320, height: 220 }],
  ['file', { title: 'Презентация', ...presentationSize }],
  ['workspace', { title: 'Ссылка на доску', width: 300, height: 110 }],
  ['link', webLinkSize],
]);
const canvasFileKinds = new Set(['sticky', 'markdown', 'image']);
const trashableFileKinds = new Set([...canvasFileKinds, 'file']);
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']);

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

function applyColor(item, color) {
  if (color === null) delete item.color;
  else if (isCanvasColor(color)) item.color = color;
  else throw problem(400, 'Выбери цвет из палитры или укажи его в формате #RRGGBB.');
}

function statIfExists(file) {
  try {
    return lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function replaceFile(file, content, { mode, beforeReplace } = {}) {
  const temporaryFile = path.join(path.dirname(file), `.canvas-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporaryFile, content, { flag: 'wx', mode });
    beforeReplace?.();
    renameSync(temporaryFile, file);
  } finally {
    if (statIfExists(temporaryFile)) unlinkSync(temporaryFile);
  }
}

function readNoteText(value) {
  if (typeof value !== 'string' || value.includes('\0')) throw problem(400, 'Ожидался текст заметки.');
  if (Buffer.byteLength(value) > maxMarkdownBytes) throw problem(413, 'Текст должен быть не больше 2 МБ.');
  return value;
}

function markdownVersion(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function withMarkdownChanges(result, ids) {
  if (ids?.length) result.changedMarkdown = ids;
  return result;
}

function clearArtifactMetadata(node) {
  delete node.artifactPath;
  delete node.artifactMessageCount;
  delete node.artifactFormatVersion;
}

function readTitle(value) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > 100) {
    throw problem(400, 'Название должно содержать от 1 до 100 символов.');
  }
  return value.trim().replace(/\s+/gu, ' ').normalize('NFC');
}

function readLinkUrl(value) {
  const url = webLink(value);
  if (!url) throw problem(400, 'Укажи ссылку в формате HTTP или HTTPS.');
  return url;
}

function fileName(title, fallback) {
  const cleaned = title
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '-')
    .replace(/^[. ]+|[. ]+$/gu, '');
  const name = Array.from(cleaned).slice(0, 60).join('') || fallback;
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)
    ? `_${name}`
    : name;
}

function readGeometry(input, previous) {
  const geometry = {};
  for (const key of geometryKeys) {
    const value = input[key] === undefined ? previous[key] : input[key];
    if (!Number.isFinite(value) || Math.abs(value) > 1e7) {
      throw problem(400, 'Координаты и размеры карточки должны быть числами.');
    }
    if ((key === 'width' || key === 'height') && value < 1) {
      throw problem(400, 'Ширина и высота должны быть больше нуля.');
    }
    geometry[key] = value;
  }
  return geometry;
}

function markdownImage({ name, path: relativePath }) {
  const alt = name.replace(/\s+/gu, ' ').replace(/[\[\]\\]/g, '\\$&');
  const link = relativePath.split('/').map((segment) => encodeURIComponent(segment)
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
  return `![${alt}](${link})`;
}

function transcriptEntry({ role, text, images = [] }) {
  const content = [text, ...images.map(markdownImage)].filter(Boolean).join('\n\n');
  return `\n## ${role === 'user' ? 'Вы' : 'Codex'}\n\n${content}\n`;
}

function threadTranscript(messages) {
  return '# Переписка\n' + messages.map(transcriptEntry).join('');
}

function parseCanvasState(content) {
  let state;
  try { state = JSON.parse(content); } catch {
    throw new Error('Файл состояния канваса повреждён.');
  }
  if (!state || !Array.isArray(state.nodes) || !Array.isArray(state.edges)) {
    throw new Error('Файл состояния канваса повреждён.');
  }
  // Older Windows builds saved nested card and chat paths with backslashes.
  if (path.sep === '\\') {
    for (const node of state.nodes) {
      for (const key of ['path', 'artifactPath', 'workingDirectory']) {
        if (typeof node?.[key] === 'string') node[key] = portablePath(node[key]);
      }
    }
  }
  return state;
}

function initializeCanvasState(file, content) {
  // Publish a complete file exclusively, so opening a folder never overwrites
  // a layout another process has just initialized.
  const temporaryFile = path.join(path.dirname(file), `.canvas-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporaryFile, content, { flag: 'wx', mode: 0o600 });
    try { linkSync(temporaryFile, file); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } finally {
    if (statIfExists(temporaryFile)) unlinkSync(temporaryFile);
  }
}

export function createBoard(directory, { initialState, createDirectory = true, createLayout = true, workspaceId = 'default' } = {}) {
  if (createDirectory) mkdirSync(directory, { recursive: true });
  const root = realpathSync(directory);
  const statePath = path.join(root, stateFileName);
  if (!statIfExists(statePath)) {
    if (!createLayout) throw problem(404, 'Карточка не найдена.');
    const content = initialState ?? JSON.stringify({ nodes: [], edges: [] }, null, 2);
    parseCanvasState(content);
    initializeCanvasState(statePath, content);
  }
  if (!lstatSync(statePath).isFile()) {
    throw new Error('Файл состояния канваса должен быть обычным файлом.');
  }
  let state = parseCanvasState(readFileSync(statePath, 'utf8'));
  // Keep history saved by earlier versions as a recovery source. New messages
  // live in this process only and are loaded from Codex when the board reopens.
  const legacyHistory = new Map();
  state.nodes = state.nodes.map(node => {
    if (node.kind !== 'chat') return node;
    const messages = Array.isArray(node.messages) ? node.messages : [];
    if (messages.length) legacyHistory.set(node.id, messages);
    return node.threadId ? { ...node, deferredHistory: true, messages } : { ...node, messages };
  });

  function get({ includeMessages = true } = {}) {
    // Drop transcripts before cloning for readers that only need the graph and files.
    const snapshot = includeMessages ? state : {
      ...state,
      nodes: state.nodes.map(node => {
        if (node.kind !== 'chat') return node;
        const { messages, ...metadata } = node;
        return metadata;
      }),
    };
    const { generatedLinks, removedThreadIds, ...publicState } = snapshot;
    return { root, ...structuredClone(publicState) };
  }

  function commit(next) {
    const nodes = next.nodes.map(node => {
      if (node.kind !== 'chat') return node;
      const { messages, preview, ...metadata } = node;
      const previousHistory = legacyHistory.get(node.id);
      return previousHistory ? { ...metadata, messages: previousHistory } : metadata;
    });
    replaceFile(statePath, JSON.stringify({ ...next, nodes }, null, 2), { mode: 0o600 });
    state = next;
  }

  function absolute(relativePath) {
    const fullPath = path.resolve(root, relativePath);
    const fromRoot = path.relative(root, fullPath);
    if (fromRoot === '..' || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
      throw problem(400, 'Путь должен находиться внутри папки канваса.');
    }
    return fullPath;
  }

  function expectPath(relativePath, isDirectory, { canonical = false } = {}) {
    const fullPath = absolute(relativePath);
    const info = statIfExists(fullPath);
    if (!info || (isDirectory ? !info.isDirectory() : !info.isFile())) {
      throw problem(409, 'Файл или папка были перемещены вне канваса.');
    }
    const realPath = realpathSync(fullPath);
    absolute(path.relative(root, realPath));
    if (realPath.normalize('NFC') !== fullPath.normalize('NFC')) {
      throw problem(409, 'Канвас не записывает данные через символические ссылки.');
    }
    return canonical ? realPath : fullPath;
  }

  function requireNode(id, nodes = state.nodes) {
    const node = nodes.find((item) => item.id === id);
    if (!node) throw problem(404, 'Карточка не найдена.');
    return node;
  }

  function requireChat(id) {
    const node = requireNode(id);
    if (node.kind !== 'chat') throw problem(400, 'Эта карточка не является чатом.');
    return node;
  }

  function getCanvasFile(id) {
    const node = requireNode(id);
    if (!canvasFileKinds.has(node.kind)) throw problem(400, 'Эта карточка не является файлом.');
    return { path: node.path, absolute: expectPath(node.path, false) };
  }

  function getReferencePath(id) {
    const node = requireNode(id);
    if (!['folder', 'file'].includes(node.kind)) throw problem(400, 'Эта карточка не является папкой или файлом.');
    return { path: node.path, absolute: expectPath(node.path, node.kind === 'folder') };
  }

  function getEditableMarkdownFile(id, nodes = state.nodes) {
    if (id.startsWith(vaultMarkdownPrefix)) {
      const relativePath = vaultMarkdownPath(id);
      if (!relativePath) throw problem(404, 'Редактируемый Markdown-файл не найден.');
      const key = vaultPathKey(path.resolve(root, relativePath));
      const reserved = nodes.some(node => [node.path, node.artifactPath].some(file =>
        typeof file === 'string' && vaultPathKey(path.resolve(root, file)) === key));
      if (reserved) throw problem(404, 'Редактируемый Markdown-файл не найден.');
      return { relativePath, absolutePath: expectPath(relativePath, false) };
    }
    const node = requireNode(id, nodes);
    const archivedChat = node.kind === 'chat' && node.archived;
    const relativePath = archivedChat ? node.artifactPath : node.kind === 'markdown' ? node.path : null;
    if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) || !/\.(md|markdown)$/iu.test(relativePath)) {
      throw problem(404, 'Редактируемый Markdown-файл не найден.');
    }
    const absolutePath = expectPath(relativePath, false);
    const key = vaultPathKey(absolutePath);
    const transcript = nodes.some(item => item.kind === 'chat' && typeof item.path === 'string'
      && vaultPathKey(path.resolve(root, item.path)) === key);
    if (transcript) throw problem(404, 'Редактируемый Markdown-файл не найден.');
    return { relativePath, absolutePath };
  }

  function getMarkdown(id, nodes) {
    const { relativePath, absolutePath } = getEditableMarkdownFile(id, nodes);
    const { bytes } = readMarkdownFile(absolutePath);
    return { path: relativePath, markdown: decodeMarkdown(bytes, { ignoreBOM: true }), version: markdownVersion(bytes) };
  }

  function saveMarkdown(id, { markdown, version }, nodes) {
    const text = readNoteText(markdown);
    if (!text.isWellFormed() || typeof version !== 'string' || !/^[a-f0-9]{64}$/u.test(version)) {
      throw problem(400, 'Не удалось прочитать текст или версию Markdown-файла.');
    }
    const { relativePath, absolutePath } = getEditableMarkdownFile(id, nodes);
    const { bytes, info } = readMarkdownFile(absolutePath);
    const changed = () => problem(409, 'Файл уже изменился. Открой актуальную версию, чтобы сохранить правки.');
    if (markdownVersion(bytes) !== version) throw changed();
    const content = Buffer.from(text, 'utf8');
    if (!content.equals(bytes)) {
      replaceFile(absolutePath, content, {
        mode: info.mode & 0o777,
        beforeReplace() {
          const current = lstatSync(expectPath(relativePath, false));
          if (current.dev !== info.dev || current.ino !== info.ino || current.size !== info.size
            || current.mtimeMs !== info.mtimeMs || current.ctimeMs !== info.ctimeMs) throw changed();
        },
      });
    }
    return { path: relativePath, markdown: text, version: markdownVersion(content) };
  }

  // Renames have already moved files to their new paths. Use the same version
  // checks as the editor for both the forward writes and any rollback.
  function commitLinked(next) {
    const { writes, generatedLinks } = planCanvasLinks(state, next, workspaceId, id => getMarkdown(id, next.nodes));
    if (generatedLinks.length) next.generatedLinks = generatedLinks;
    else delete next.generatedLinks;
    const undo = [];
    try {
      for (const { id, original, markdown } of writes) {
        const { version } = saveMarkdown(id, { version: original.version, markdown }, next.nodes);
        undo.push({ id, version, markdown: original.markdown });
      }
      commit(next);
    } catch (error) {
      for (const change of undo.reverse()) {
        try { saveMarkdown(change.id, change, next.nodes); }
        catch (failure) { console.error('Не удалось восстановить ссылку в заметке:', failure.message); }
      }
      throw error;
    }
    return writes.map(({ id }) => id);
  }

  function getChatImageFolder(id) {
    const node = requireChat(id);
    if (node.deferredHistory) throw problem(409, 'Сначала открой историю чата.');
    expectPath(chatTranscriptFolder(node), true);
    const folder = imageFolder(node);
    const destination = absolute(folder);
    if (!statIfExists(destination)) {
      try {
        mkdirSync(destination);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    return expectPath(folder, true);
  }

  function readChatImages(node, images) {
    if (!Array.isArray(images)) throw problem(400, 'Ожидался список изображений.');
    const folder = imageFolder(node);
    const folderName = posix.basename(folder);
    return images.map((image) => {
      const { name, path: relativePath } = image ?? {};
      if (typeof name !== 'string' || !name.trim() || typeof relativePath !== 'string') {
        throw problem(400, 'У изображения должны быть название и путь.');
      }
      const [directory, filename, ...remaining] = relativePath.split('/');
      if (
        directory !== folderName || !filename || remaining.length
        || filename === '.' || filename === '..' || /[\\\u0000]/u.test(filename)
      ) {
        throw problem(400, 'Изображение должно находиться в папке этого чата.');
      }
      expectPath(posix.join(folder, filename), false);
      return { name, path: relativePath };
    });
  }

  function parentFolder(parentId, movingId) {
    if (parentId === null) return '';
    const parent = requireNode(parentId);
    if (parent.kind !== 'frame') throw problem(400, 'Вложение возможно только в рамку.');
    for (let ancestor = parent; ancestor; ancestor = ancestor.parentId ? requireNode(ancestor.parentId) : null) {
      if (ancestor.id === movingId) throw problem(400, 'Рамку нельзя поместить внутрь самой себя.');
    }
    expectPath(parent.path, true);
    return parent.path;
  }

  function availablePath(folder, title, kind, currentPath, titleSuffix = '', fileExtension, reservedPaths) {
    const baseName = fileName(title, itemDefaults.get(kind).title);
    const name = titleSuffix ? Array.from(baseName).slice(0, 54).join('') + titleSuffix : baseName;
    const extension = kind === 'frame' ? '' : kind === 'image' || kind === 'file' ? fileExtension
      : kind === 'markdown' && currentPath ? posix.extname(currentPath) : '.md';
    const currentInfo = currentPath ? statIfExists(absolute(currentPath)) : null;
    for (let suffix = 1; ; suffix += 1) {
      const candidateName = suffix === 1 ? name : `${name} ${suffix}`;
      const candidate = posix.join(folder, candidateName + extension);
      if (candidate === currentPath) return candidate;
      if (reservedPaths?.has(pathKey(root, candidate))) continue;
      const existing = statIfExists(absolute(candidate));
      if (!existing) return candidate;
      if (
        currentInfo && existing.dev === currentInfo.dev && existing.ino === currentInfo.ino
        && candidate.toLowerCase() === currentPath.toLowerCase()
      ) {
        return candidate;
      }
    }
  }

  function create(input) {
    const { kind, parentId = null } = input;
    const defaults = itemDefaults.get(kind);
    if (!defaults) throw problem(400, 'Неизвестный тип карточки.');
    const runDefaults = readChatDefaults(input);
    const url = kind === 'link' ? readLinkUrl(input.url) : null;
    const title = readTitle(input.title ?? (url ? new URL(url).hostname.slice(0, 100) : defaults.title));
    const geometry = readGeometry(input, { x: 0, y: 0, ...defaults });
    const node = { id: randomUUID(), kind, title, parentId, ...geometry };
    if (input.color !== undefined) applyColor(node, input.color);
    if (kind === 'workspace') {
      if (parentId !== null) throw problem(400, 'Ссылку на доску нельзя поместить в рамку.');
      const { targetWorkspaceId } = input;
      if (typeof targetWorkspaceId !== 'string' || (targetWorkspaceId !== 'default' && !workspaceIdPattern.test(targetWorkspaceId))) {
        throw problem(400, 'Неверный идентификатор доски.');
      }
      node.targetWorkspaceId = targetWorkspaceId;
      commit({ ...state, nodes: [...state.nodes, node] });
      return structuredClone(node);
    }
    if (kind === 'link') {
      parentFolder(parentId);
      node.url = url;
      commit({ ...state, nodes: [...state.nodes, node] });
      return structuredClone(node);
    }
    let content;
    if (kind === 'file') {
      content = input.extension === '.xlsx'
        ? spreadsheetContent(input.extension, input.bytes) : presentationContent(input.extension, input.bytes);
    } else if (kind === 'image') {
      if (!imageExtensions.has(input.extension) || !Buffer.isBuffer(input.bytes) || !input.bytes.length) {
        throw problem(400, 'Не удалось прочитать изображение.');
      }
      content = input.bytes;
    } else if (kind === 'sticky' || kind === 'markdown') {
      content = readNoteText(kind === 'sticky' ? input.text ?? '' : input.text);
    }
    const folder = parentFolder(parentId);
    expectPath(folder, true);
    if (kind === 'sticky') node.text = content;
    if (kind === 'chat') {
      Object.assign(node, { archived: false, messages: [] });
      node.autoTitle = input.autoTitle === true || (input.autoTitle === undefined && input.title == null);
      if (input.promptTemplate !== undefined) node.promptTemplate = readNoteText(input.promptTemplate);
      // Display examples separately so they never enter a transcript or a linked chat.
      if (input.exampleDialogue !== undefined) {
        const { question, answer, detail } = input.exampleDialogue ?? {};
        node.exampleDialogue = {
          question: readNoteText(question), answer: readNoteText(answer), detail: readNoteText(detail),
        };
      }
      if (runDefaults) node.runDefaults = runDefaults;
      commit({ ...state, nodes: [...state.nodes, node] });
      return structuredClone(node);
    }
    const relativePath = availablePath(folder, title, kind, undefined, '', input.extension);
    node.path = relativePath;
    const destination = absolute(relativePath);
    if (kind === 'frame') {
      mkdirSync(destination);
    } else {
      writeFileSync(destination, content, { flag: 'wx' });
    }
    try {
      commit({ ...state, nodes: [...state.nodes, node] });
    } catch (error) {
      if (kind === 'frame') rmdirSync(destination);
      else unlinkSync(destination);
      throw error;
    }
    return structuredClone(node);
  }

  function syncFolder({ threads = [], excludedRoots = [] } = {}) {
    const original = new Map(state.nodes.map(node => [node.id, node]));
    const nodes = new Map(original);
    const usedPaths = new Map();
    for (const node of state.nodes) {
      if (node.path) usedPaths.set(pathKey(root, node.path), node);
      if (node.artifactPath) usedPaths.set(pathKey(root, node.artifactPath), node);
    }
    const usedThreads = new Set(state.removedThreadIds);
    for (const node of state.nodes) if (node.kind === 'chat') usedThreads.add(node.threadId);
    const folders = new Map([[pathKey(root, ''), null]]);
    for (const entry of folderEntries(root, excludedRoots)) {
      const key = pathKey(root, entry.path);
      let node = usedPaths.get(key);
      if (!node) {
        node = { id: randomUUID(), ...entry };
        nodes.set(node.id, node);
        usedPaths.set(key, node);
      } else if (node.kind === 'folder' && entry.kind === 'frame') {
        node = { ...node, kind: 'frame', width: Math.max(node.width, 360), height: Math.max(node.height, 210) };
        nodes.set(node.id, node);
      }
      if (entry.kind === 'frame' && node.kind === 'frame') folders.set(key, node.id);
    }
    for (const thread of threads) {
      if (!folders.has(pathKey(root, thread.folder)) || typeof thread.id !== 'string' || !thread.id || usedThreads.has(thread.id)) continue;
      const title = Array.from((typeof thread.title === 'string' ? thread.title : '').replace(/[\p{Cc}]/gu, ' ').trim())
        .slice(0, 100).join('') || 'Чат Codex';
      const preview = typeof thread.preview === 'string' ? Array.from(thread.preview.replace(/[\p{Cc}]/gu, ' ').trim())
        .slice(0, 280).join('') : '';
      usedThreads.add(thread.id);
      const id = randomUUID();
      nodes.set(id, { id, kind: 'chat', title, threadId: thread.id, imported: true, deferredHistory: true,
        workingDirectory: portablePath(thread.folder), archived: false, messages: [], ...(preview ? { preview } : {}) });
    }

    const children = new Map();
    const needsPlacement = new Set();
    for (const node of nodes.values()) {
      const location = node.kind === 'chat' && !node.path
        ? node.workingDirectory ?? nodes.get(node.parentId)?.path ?? '' : containingFolder(node);
      const folder = node.kind === 'link' ? undefined : folders.get(pathKey(root, location));
      const parentId = folder === undefined ? node.parentId ?? null : folder;
      if (node.parentId !== parentId) {
        nodes.set(node.id, { ...node, parentId });
        needsPlacement.add(node.id);
      }
      // Retain path and thread reservations, but leave the space free for new cards.
      if (node.hidden) continue;
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(node.id);
    }
    // A folder's children determine its size before it is placed among its siblings.
    for (const parentId of [...folders.values()].reverse()) {
      const fixed = [];
      const added = [];
      const grown = [];
      for (const id of children.get(parentId) ?? []) {
        const node = nodes.get(id);
        const before = original.get(id);
        if (needsPlacement.has(id)) added.push(node);
        else if (node.imported && node.kind === 'frame' && (node.width > before?.width || node.height > before?.height)) grown.push(node);
        else fixed.push(node);
      }
      for (const node of grown) {
        if (fixed.some(other => overlaps(node, other))) added.push(node);
        else fixed.push(node);
      }
      const placed = placeFolderEntries(fixed, added, parentId !== null);
      for (const node of placed) nodes.set(node.id, node);
      if (parentId !== null) nodes.set(parentId, fitFolderFrame(nodes.get(parentId), [...fixed, ...placed]));
    }
    const next = [...nodes.values()];
    if (next.length !== original.size || next.some(node => node !== original.get(node.id))) {
      commit({ ...state, nodes: next });
    }
    return get();
  }

  function getFolderPath(id) {
    const node = requireNode(id);
    if (!['frame', 'folder'].includes(node.kind)) throw problem(400, 'Выбери папку.');
    const folder = expectPath(node.path, true);
    if (folder === root) throw problem(400, 'Выбери вложенную папку.');
    return folder;
  }

  function getTrashFilePath(id, expectedPath) {
    const node = requireNode(id);
    if (!trashableFileKinds.has(node.kind)) throw problem(400, 'Выбери файл, изображение, заметку или стикер.');
    if (typeof expectedPath !== 'string' || !expectedPath) throw problem(400, 'Укажи путь к файлу.');
    if (node.path !== expectedPath) throw problem(409, 'Путь к файлу изменился. Обнови канвас.');
    if (!node.path.split('/').every(isProjectSegment)) throw problem(403, 'Этот файл нельзя удалить из Orbiwise.');
    return expectPath(node.path, false, { canonical: true });
  }

  function getTrashChat(id, expected) {
    const node = requireChat(id);
    for (const key of ['path', 'artifactPath', 'threadId']) {
      if (!expected || !Object.hasOwn(expected, key)) throw problem(400, 'Подтверди удаление выбранного чата.');
      if ((node[key] ?? null) !== expected[key]) throw problem(409, 'Чат изменился. Обнови канвас и проверь файлы.');
    }

    // The client confirms the snapshot. Only the board can supply filesystem paths.
    const folder = chatFolder(node);
    const base = expectPath(folder, true, { canonical: true });
    const files = new Set();
    const addMarkdown = (file, allowArchive) => {
      if (typeof file !== 'string' || !/\.md$/iu.test(file) || !isProjectSegment(posix.basename(file))
        || (file !== posix.join(folder, posix.basename(file)) &&
          !(allowArchive && file === posix.join(folder, archiveDirectory, posix.basename(file))))) {
        throw problem(403, 'Некорректный путь к файлу чата.');
      }
      files.add(expectPath(file, false, { canonical: true }));
    };
    if (node.path) addMarkdown(node.path, true);
    if (node.artifactPath) addMarkdown(node.artifactPath, false);

    // Only sent attachments belong to the chat. Never trash an entire directory
    // based on its name, or follow arbitrary Markdown links.
    const attachments = imageFolder(node);
    for (const message of [...(node.messages ?? []), ...(node.chatAttachments ?? []), ...(legacyHistory.get(id) ?? [])]) {
      for (const image of message.images ?? []) {
        const name = posix.basename(image.path);
        if (!isProjectSegment(name) || image.path !== posix.join(posix.basename(attachments), name)) {
          throw problem(403, 'Некорректный путь к вложению чата.');
        }
        const file = posix.join(attachments, name);
        if (statIfExists(absolute(file))) files.add(expectPath(file, false, { canonical: true }));
      }
    }
    return { base, files, attachments: absolute(attachments) };
  }

  function edgesWithout(removed) {
    return state.edges.filter(edge => !removed.has(edge.source) && !removed.has(edge.target));
  }

  function forgetNodes(removed, threadId) {
    if (!removed.size) return null;
    const previous = state;
    const next = { ...state, nodes: state.nodes.filter(node => !removed.has(node.id)), edges: edgesWithout(removed) };
    // A local deletion must survive the next Codex thread/list and a restart.
    if (threadId) next.removedThreadIds = [...(state.removedThreadIds ?? []), threadId];
    if (state.generatedLinks) next.generatedLinks = state.generatedLinks.filter(pair => pair.every(id => !removed.has(id)));
    commit(next);
    return () => commit(previous);
  }

  function forgetFile(file) {
    // A regular file in one folder may be internal data in a parent folder.
    if (!path.relative(root, file).split(path.sep).every(isProjectSegment)) {
      throw problem(403, 'Этот файл нельзя удалить из Orbiwise.');
    }
    return forgetChatFiles([file]);
  }

  function forgetChatFiles(files, chatId) {
    const owner = chatId ? requireChat(chatId) : null;
    const keys = new Set(Array.from(files, file => pathKey(root, file)));
    const chatKeys = new Set(Array.from(keys, vaultPathKey));
    const removed = new Set(owner ? [owner.id] : []);
    for (const node of state.nodes) {
      if (node === owner) continue;
      if (node.kind === 'chat' && [node.path, node.artifactPath].some(value =>
        typeof value === 'string' && chatKeys.has(vaultPathKey(path.resolve(root, value))))) {
        throw problem(409, 'Этот файл принадлежит чату. Для удаления выбери карточку самого чата.');
      }
      if (trashableFileKinds.has(node.kind) && keys.has(pathKey(root, node.path))) removed.add(node.id);
    }
    return forgetNodes(removed, owner?.threadId);
  }

  function forgetFolder(folder) {
    const belongsToFolder = file => typeof file === 'string' && inside(folder, path.resolve(root, file));
    const removed = new Set(state.nodes.filter(node => [node.path, node.workingDirectory, node.artifactPath]
      .some(belongsToFolder)).map(node => node.id));
    let size;
    do {
      size = removed.size;
      for (const node of state.nodes) if (removed.has(node.parentId)) removed.add(node.id);
    } while (removed.size !== size);
    return forgetNodes(removed);
  }

  function newTranscriptPath(node) {
    const folder = chatFolder(node);
    expectPath(folder, true);
    const reservedPaths = new Set(state.nodes.flatMap(item => [pathKey(root, item.path), pathKey(root, item.artifactPath)]));
    return availablePath(folder, node.title, 'chat', undefined, '', undefined, reservedPaths);
  }

  function hydrateThread(id, messages, { refresh = false } = {}) {
    const node = requireChat(id);
    if (!node.deferredHistory && !refresh) return structuredClone(node);
    if (!Array.isArray(messages)) throw problem(400, 'Не удалось прочитать историю чата.');
    const previous = legacyHistory.get(id) ?? [];
    const previousUsers = previous.filter(message => message.role === 'user');
    const attachmentKey = (turnId, inputIndex = 0) => JSON.stringify([turnId, inputIndex]);
    const attachments = new Map((node.chatAttachments ?? []).filter(message => message.turnId)
      .map(({ turnId, inputIndex, images }) => [attachmentKey(turnId, inputIndex), images]));
    let userIndex = 0;
    const history = messages.filter(message => ['user', 'assistant'].includes(message?.role) && typeof message.text === 'string')
      .map(({ role, text, turnId, inputIndex, inputText }) => {
        if (role === 'assistant') return { role, text };
        const earlier = previousUsers[userIndex++];
        const images = attachments.get(attachmentKey(turnId, inputIndex))
          ?? (earlier?.text === (inputText ?? text) ? earlier.images : undefined);
        return { role, text: images?.length ? inputText ?? text : text,
          ...(turnId && { turnId }), ...(inputIndex > 0 && { inputIndex }), ...(images?.length && { images }) };
      });
    const updated = { ...node, messages: history.length ? history : previous };
    delete updated.deferredHistory;
    state = { ...state, nodes: state.nodes.map(item => item.id === id ? updated : item) };
    return structuredClone(updated);
  }

  function saveChatTranscript(id) {
    const node = requireChat(id);
    if (node.deferredHistory) throw problem(409, 'Сначала открой историю чата.');
    if (!node.messages.length) throw problem(400, 'В чате пока нет переписки.');
    const relativePath = newTranscriptPath(node);
    const destination = absolute(relativePath);
    const imagesBase = posix.relative(chatFolder(node), chatTranscriptFolder(node));
    const messages = node.messages.map(message => message.images?.length ? {
      ...message, images: message.images.map(image => ({ ...image, path: posix.join(imagesBase, image.path) })),
    } : message);
    const temporaryFile = path.join(path.dirname(destination), `.canvas-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporaryFile, threadTranscript(messages), { flag: 'wx', mode: 0o600 });
      linkSync(temporaryFile, destination);
    } catch (error) {
      if (error.code === 'EEXIST') throw problem(409, 'Файл с таким названием уже появился. Сохрани ещё раз.');
      throw error;
    } finally {
      if (statIfExists(temporaryFile)) unlinkSync(temporaryFile);
    }
    return { path: relativePath };
  }

  function chatFolder(node) {
    return node.workingDirectory ?? parentFolder(node.parentId);
  }

  function chatTranscriptFolder(node) {
    return node.path ? posix.dirname(node.path) : chatFolder(node);
  }

  function imageFolder(node) {
    return posix.join(chatTranscriptFolder(node), `chat-images-${node.id}`);
  }

  function forkSource(id) {
    const source = requireChat(id);
    if (source.archived) throw problem(409, 'Сначала верни чат из архива.');
    if (source.deferredHistory) throw problem(409, 'Сначала открой историю чата.');
    if (!source.threadId && source.messages.length) throw problem(409, 'У чата нет связанной сессии Codex.');
    expectPath(chatFolder(source), true);
    for (const message of source.messages) {
      if (message.images) readChatImages(source, message.images);
    }
    return source;
  }

  function checkChatFork(id) {
    const source = forkSource(id);
    const titles = new Set(state.nodes.filter(node => node.parentId === source.parentId).map(node => node.title));
    const base = Array.from(source.title);
    for (let i = 1; ; i++) {
      const suffix = i === 1 ? ' · копия' : ' · копия ' + i;
      const title = base.slice(0, 100 - suffix.length).join('').trimEnd() + suffix;
      if (!titles.has(title)) return title;
    }
  }

  function forkChat(id, { threadId, title }) {
    // The source folder or an attachment may have changed while Codex was forking.
    const source = forkSource(id);
    if (source.threadId || threadId !== undefined) {
      if (typeof threadId !== 'string' || !threadId.trim() || state.nodes.some(item => item.threadId === threadId)) {
        throw problem(409, 'Не удалось получить отдельную сессию Codex для нового чата.');
      }
    }
    const position = chatForkPosition(source, state.nodes);
    const node = { ...structuredClone(source), id: randomUUID(), title: readTitle(title), autoTitle: false,
      ...readGeometry(position, source) };
    if (threadId) node.threadId = threadId;
    delete node.hidden;
    delete node.path;
    delete node.chatAttachments;
    clearArtifactMetadata(node);

    const nodes = [...state.nodes, node];
    const frames = [];
    for (let child = node; child.parentId;) {
      const index = nodes.findIndex(item => item.id === child.parentId);
      const parent = nodes[index];
      if (parent?.kind !== 'frame' || frames.some(item => item.id === parent.id)) break;
      child = fitFolderFrame(parent, [child]);
      if (child === parent) break;
      nodes[index] = child;
      frames.push(child);
    }
    const edges = [];
    for (const edge of state.edges) {
      if (edge.target === id && edge.source !== id) edges.push({ ...edge, id: randomUUID(), target: node.id });
    }

    const createdFiles = new Set();
    const createdFolders = [];
    let changedMarkdown;
    try {
      const folder = absolute(imageFolder(node));
      for (const message of node.messages) {
        for (const image of message.images ?? []) {
          if (!createdFolders.length) {
            mkdirSync(folder, { mode: 0o700 });
            createdFolders.push(folder);
          }
          const filename = posix.basename(image.path);
          const destination = path.join(folder, filename);
          if (!createdFiles.has(destination)) {
            const original = absolute(posix.join(imageFolder(source), filename));
            copyFileSync(original, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
            createdFiles.add(destination);
          }
          image.path = `${path.basename(folder)}/${filename}`;
        }
      }
      const attachments = node.messages.filter(message => message.images?.length)
        .map(({ turnId, inputIndex, images }) => ({ turnId, ...(inputIndex > 0 && { inputIndex }), images }));
      if (attachments.length) node.chatAttachments = attachments;
      changedMarkdown = commitLinked({ ...state, nodes, edges: [...state.edges, ...edges] });
    } catch (error) {
      for (const file of createdFiles) unlinkSync(file);
      cleanFolders(createdFolders);
      throw error;
    }
    return withMarkdownChanges(structuredClone({ node, edges, frames }), changedMarkdown);
  }

  function findArtifact(node) {
    if (!node.artifactPath || !statIfExists(absolute(node.artifactPath))) return null;
    return expectPath(node.artifactPath, false);
  }

  function getArtifact(id) {
    const node = requireChat(id);
    const file = findArtifact(node);
    if (!file) throw problem(404, 'Итоговый Markdown-файл не найден.');
    return { path: node.artifactPath, markdown: readFileSync(file, 'utf8') };
  }

  function getArchiveFolder(folder, created) {
    const archive = posix.join(folder, archiveDirectory);
    if (state.nodes.some(node => node.kind === 'frame' && node.path.toLowerCase() === archive.toLowerCase())) {
      throw problem(409, 'Папка chat_archive уже используется рамкой.');
    }
    const destination = absolute(archive);
    if (!statIfExists(destination)) {
      mkdirSync(destination);
      created.push(destination);
    }
    expectPath(archive, true);
    return archive;
  }

  function cleanFolders(created) {
    for (const folder of created.reverse()) {
      try {
        rmdirSync(folder);
      } catch {
        // A nonempty folder can hold data added outside this operation.
      }
    }
  }

  function planImageMove(node, updated, moves) {
    const source = imageFolder(node);
    const target = imageFolder(updated);
    if (source !== target && statIfExists(absolute(source))) {
      if (statIfExists(absolute(target))) {
        throw problem(409, 'В целевой папке уже есть папка изображений этого чата.');
      }
      moves.push({ source: expectPath(source, true), destination: absolute(target) });
    }
  }

  function performMoves(moves, completed) {
    for (const move of moves) {
      const target = statIfExists(move.destination);
      if (target) {
        const source = statIfExists(move.source);
        const sameFile = source && source.dev === target.dev && source.ino === target.ino;
        if (move.rejectExisting || !sameFile || move.source.toLowerCase() !== move.destination.toLowerCase()) {
          throw problem(409, 'Файл или папка с таким именем уже существуют.');
        }
      }
      renameSync(move.source, move.destination);
      completed.push(move);
    }
  }

  function undoMoves(completed) {
    for (const { source, destination } of completed.reverse()) renameSync(destination, source);
  }

  function arrangeArchive(node, { markdown, formatVersion, reuse }) {
    const folder = chatFolder(node);
    expectPath(folder, true);
    const priorArtifact = findArtifact(node);
    const storedInArchive = !node.path || posix.dirname(node.path) === posix.join(folder, archiveDirectory);
    const currentRootFile = storedInArchive ? node.artifactPath : node.path;
    const artifactPath = availablePath(folder, node.title, 'chat', currentRootFile);
    if (reuse && storedInArchive && artifactPath === node.artifactPath) {
      return node.archived ? structuredClone(node) : update(node.id, { archived: true });
    }

    const created = [];
    const completed = [];
    const summary = absolute(artifactPath);
    let temporaryFile;
    let summaryWritten = false;
    try {
      const archive = !storedInArchive || (priorArtifact && !reuse) ? getArchiveFolder(folder, created) : null;
      const transcriptPath = storedInArchive ? node.path : availablePath(archive, node.title, 'chat', node.path);
      const updated = { ...node, ...(transcriptPath && { path: transcriptPath }), archived: true, artifactPath };
      const moves = [];
      if (transcriptPath !== node.path) {
        moves.push({ source: expectPath(node.path, false), destination: absolute(transcriptPath) });
        planImageMove(node, updated, moves);
      }
      if (reuse) {
        if (artifactPath !== node.artifactPath) moves.push({ source: priorArtifact, destination: summary });
      } else {
        if (priorArtifact) {
          const previous = availablePath(archive, node.title, 'chat', undefined, previousArtifactSuffix);
          moves.push({ source: priorArtifact, destination: absolute(previous) });
        }
        updated.artifactMessageCount = node.messages.length;
        if (formatVersion === undefined) delete updated.artifactFormatVersion;
        else updated.artifactFormatVersion = formatVersion;
        temporaryFile = path.join(path.dirname(summary), `.canvas-${randomUUID()}.tmp`);
        writeFileSync(temporaryFile, markdown.trim() + '\n', { flag: 'wx' });
      }
      performMoves(moves, completed);
      if (temporaryFile) {
        linkSync(temporaryFile, summary);
        summaryWritten = true;
      }
      const nodes = state.nodes.map(item => item.id === node.id ? updated : item);
      commit({ ...state, nodes });
      return structuredClone(updated);
    } catch (error) {
      if (summaryWritten) unlinkSync(summary);
      undoMoves(completed);
      cleanFolders(created);
      throw error;
    } finally {
      if (temporaryFile && statIfExists(temporaryFile)) unlinkSync(temporaryFile);
    }
  }

  function archiveChat(id, { markdown, formatVersion } = {}) {
    const node = requireChat(id);
    if (node.deferredHistory) throw problem(409, 'Сначала открой историю чата.');
    if (formatVersion !== undefined && (!Number.isSafeInteger(formatVersion) || formatVersion < 0)) {
      throw problem(400, 'Неверная версия формата итоговой заметки.');
    }
    if (
      node.artifactMessageCount === node.messages.length
      && node.artifactFormatVersion === formatVersion
    ) {
      if (findArtifact(node)) return arrangeArchive(node, { reuse: true });
      if (markdown === undefined) throw problem(404, 'Итоговый Markdown-файл не найден.');
    }
    if (markdown === undefined && !node.artifactPath) {
      throw problem(404, 'Итоговый Markdown-файл не найден.');
    }
    if (typeof markdown !== 'string' || !/[\p{L}\p{N}]/u.test(markdown)) {
      throw problem(400, 'Итоговый Markdown-файл должен содержать текст.');
    }

    return arrangeArchive(node, { markdown, formatVersion, reuse: false });
  }

  function update(id, patch) {
    const node = requireNode(id);
    if (patch.expectedPath !== undefined) {
      if (node.kind !== 'markdown' || patch.title === undefined || typeof patch.expectedPath !== 'string' || !patch.expectedPath) {
        throw problem(400, 'Укажи текущий путь Markdown-файла для переименования.');
      }
      if (patch.expectedPath !== node.path) throw problem(409, 'Путь к файлу изменился. Обнови канвас.');
    }
    let changedMarkdown;
    let title = patch.title === undefined ? node.title : readTitle(patch.title);
    if (node.kind === 'markdown' && patch.title !== undefined) {
      title = readTitle(title.replace(/\.(?:md|markdown)$/iu, ''));
    } else if (node.kind === 'file' && !node.imported && title !== node.title) {
      const extension = posix.extname(node.path).toLowerCase();
      if (extension && title.toLowerCase().endsWith(extension)) title = readTitle(title.slice(0, -extension.length));
    }
    const parentId = patch.parentId === undefined ? node.parentId : patch.parentId;
    const moved = parentId !== node.parentId;
    const updated = { ...node, title, parentId, ...readGeometry(patch, node) };
    if (node.kind === 'chat' && patch.title !== undefined) updated.autoTitle = false;
    if (patch.archived !== undefined) {
      if (node.kind !== 'chat' || typeof patch.archived !== 'boolean') {
        throw problem(400, 'Архивировать можно только чат.');
      }
      updated.archived = patch.archived;
    }
    if (patch.threadId !== undefined) {
      if (
        node.kind !== 'chat'
        || (patch.threadId !== null && (typeof patch.threadId !== 'string' || !patch.threadId.trim()))
      ) {
        throw problem(400, 'Неверный идентификатор чата Codex.');
      }
      updated.threadId = patch.threadId;
    }
    if (patch.color !== undefined) applyColor(updated, patch.color);

    if (patch.url !== undefined) {
      if (node.kind !== 'link') throw problem(400, 'Адрес можно изменить только у веб-ссылки.');
      updated.url = readLinkUrl(patch.url);
    }
    let previousText;
    if (patch.text !== undefined) {
      if (node.kind !== 'sticky') throw problem(400, 'В карточке можно редактировать только текст стикера.');
      updated.text = readNoteText(patch.text);
      previousText = readFileSync(expectPath(node.path, false));
    }
    if (node.kind === 'link') {
      if (moved) parentFolder(parentId, id);
      commit({ ...state, nodes: state.nodes.map(item => item.id === id ? updated : item) });
      return structuredClone(updated);
    }
    if (moved && (!canMoveCanvasCard(node) || (node.imported && title !== node.title))) {
      throw problem(400, 'Эту карточку нельзя переместить в рамку.');
    }
    // Imported Markdown notes can be renamed in their original folder.
    if (node.kind === 'workspace' || (node.imported && node.kind !== 'markdown' && !moved)) {
      if (node.imported && title !== node.title && node.kind !== 'chat') throw problem(400, 'Переименуй исходный файл или папку в Finder.');
      const next = { ...state, nodes: state.nodes.map(item => item.id === id ? updated : item) };
      if (title !== node.title && node.kind === 'chat') changedMarkdown = commitLinked(next);
      else commit(next);
      return withMarkdownChanges(structuredClone(updated), changedMarkdown);
    }
    const created = [];
    const completed = [];
    let textFile;
    try {
      const moves = [];
      if (title !== node.title || moved) {
        const markdownFile = node.kind === 'markdown' ? getEditableMarkdownFile(id) : null;
        if (moved) delete updated.workingDirectory;
        const folder = !moved && node.kind === 'chat' ? chatFolder(node)
          : !moved && markdownFile ? posix.dirname(markdownFile.relativePath) : parentFolder(parentId, id);
        const storedInArchive = node.kind === 'chat' && node.path
          && posix.dirname(node.path) === posix.join(chatFolder(node), archiveDirectory);
        const noteFolder = storedInArchive ? getArchiveFolder(folder, created) : folder;
        if (node.path && (node.kind !== 'chat' || moved)) {
          const extension = posix.extname(node.path);
          if (moved && node.imported) {
            updated.path = posix.join(noteFolder, posix.basename(node.path));
          } else if (markdownFile && patch.title !== undefined) {
            updated.path = posix.join(noteFolder, fileName(title, itemDefaults.get('markdown').title) + extension);
          } else {
            updated.path = availablePath(noteFolder, title, node.kind, node.path, '', extension);
          }
          if (updated.path !== node.path) {
            moves.push({
              source: markdownFile?.absolutePath ?? expectPath(node.path, node.kind === 'frame'),
              destination: absolute(updated.path),
              rejectExisting: moved && node.imported,
            });
          }
        }
        if (node.kind === 'chat') planImageMove(node, updated, moves);
        if (node.artifactPath) {
          const source = findArtifact(node);
          if (source) {
            const suffix = storedInArchive ? '' : oldArtifactSuffix;
            updated.artifactPath = availablePath(folder, title, 'chat', node.artifactPath, suffix);
            if (updated.artifactPath !== node.artifactPath) {
              moves.push({ source, destination: absolute(updated.artifactPath) });
            }
          } else {
            clearArtifactMetadata(updated);
          }
        }
      }
      const directoryPrefix = `${node.path}/`;
      const nodes = state.nodes.map((item) => {
        if (item.id === id) return updated;
        if (node.kind === 'frame' && moves.length && (item.path?.startsWith(directoryPrefix)
          || item.workingDirectory === node.path || item.workingDirectory?.startsWith(directoryPrefix))) {
          const descendant = { ...item };
          if (item.path?.startsWith(directoryPrefix)) descendant.path = posix.join(updated.path, item.path.slice(directoryPrefix.length));
          if (item.workingDirectory === node.path || item.workingDirectory?.startsWith(directoryPrefix)) {
            descendant.workingDirectory = posix.join(updated.path, posix.relative(node.path, item.workingDirectory));
          }
          if (item.artifactPath?.startsWith(directoryPrefix)) {
            if (statIfExists(absolute(item.artifactPath))) {
              descendant.artifactPath = posix.join(updated.path, item.artifactPath.slice(directoryPrefix.length));
            } else {
              clearArtifactMetadata(descendant);
            }
          }
          return descendant;
        }
        return item;
      });
      performMoves(moves, completed);
      if (previousText) {
        const destination = expectPath(updated.path, false);
        replaceFile(destination, updated.text);
        textFile = destination;
      }
      if (moves.length || title !== node.title) changedMarkdown = commitLinked({ ...state, nodes });
      else commit({ ...state, nodes });
    } catch (error) {
      if (textFile) replaceFile(textFile, previousText);
      undoMoves(completed);
      cleanFolders(created);
      throw error;
    }
    return withMarkdownChanges(structuredClone(updated), changedMarkdown);
  }

  function appendMessage(id, message) {
    const node = requireChat(id);
    if (node.deferredHistory) throw problem(409, 'Сначала открой историю чата.');
    const { role, text = '', images = [], turnId, inputIndex } = message;
    if (!['user', 'assistant'].includes(role) || typeof text !== 'string') {
      throw problem(400, 'Неверный формат сообщения.');
    }
    const attachments = readChatImages(node, images);
    if (!text.trim() && !attachments.length) {
      throw problem(400, 'Сообщение должно содержать текст или изображение.');
    }
    const entry = { role, text };
    if (typeof turnId === 'string' && turnId) entry.turnId = turnId;
    if (Number.isSafeInteger(inputIndex) && inputIndex > 0) entry.inputIndex = inputIndex;
    if (attachments.length) entry.images = attachments;
    const updated = { ...node, messages: [...node.messages, entry] };
    if (attachments.length) {
      updated.chatAttachments = [...(node.chatAttachments ?? []), {
        turnId: entry.turnId, ...(entry.inputIndex && { inputIndex: entry.inputIndex }), images: attachments,
      }];
    }
    const nodes = state.nodes.map((item) => item.id === id ? updated : item);
    if (attachments.length) commit({ ...state, nodes });
    else state = { ...state, nodes };
    return structuredClone(updated);
  }

  function mapSelection(ids, apply) {
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim())) {
      throw problem(400, 'Выбери карточки.');
    }
    const remaining = new Set(ids);
    if (remaining.size !== ids.length) throw problem(400, 'В списке есть повторяющиеся карточки.');
    const nodes = state.nodes.map(node => {
      if (!remaining.delete(node.id)) return node;
      const updated = { ...node };
      apply(updated);
      return updated;
    });
    if (remaining.size) throw problem(404, 'Карточка не найдена.');
    return nodes;
  }

  function setNodeColors(ids, color) {
    const nodes = mapSelection(ids, node => applyColor(node, color));
    commit({ ...state, nodes });
    return { ids, color };
  }

  function setNodeVisibility(ids, hidden) {
    if (typeof hidden !== 'boolean') throw problem(400, 'Укажи видимость карточек.');
    const nodes = mapSelection(ids, node => {
      if (node.kind !== 'chat' && !trashableFileKinds.has(node.kind)) {
        throw problem(400, 'Убрать с канваса можно только файлы, заметки, изображения, стикеры и чаты.');
      }
      if (hidden) node.hidden = true;
      else delete node.hidden;
    });
    commit({ ...state, nodes, edges: hidden ? edgesWithout(new Set(ids)) : state.edges });
    return get();
  }

  function setEdges(value, { compact = false } = {}) {
    if (!Array.isArray(value)) throw problem(400, 'Ожидался список связей.');
    const existing = new Set(state.nodes.filter(item => !item.hidden).map(item => item.id));
    const ids = new Set();
    const edges = value.map((edge) => {
      const { id, source, target, sourceHandle, targetHandle, label } = edge ?? {};
      if (typeof id !== 'string' || !id || ids.has(id) || !existing.has(source) || !existing.has(target)) {
        throw problem(400, 'Связь должна соединять существующие карточки.');
      }
      ids.add(id);
      const result = { id, source, target };
      if (edge.color !== undefined) applyColor(result, edge.color);
      if (typeof sourceHandle === 'string') result.sourceHandle = sourceHandle;
      if (typeof targetHandle === 'string') result.targetHandle = targetHandle;
      if (typeof label === 'string') result.label = label;
      return result;
    });
    const changedMarkdown = commitLinked({ ...state, edges });
    // A connector edit in the current client needs no copy of the chat history.
    return withMarkdownChanges(compact ? { edges: structuredClone(edges) } : get(), changedMarkdown);
  }

  function removeWorkspaceLink(id) {
    if (requireNode(id).kind !== 'workspace') throw problem(400, 'Эта карточка не является ссылкой на доску.');
    forgetNodes(new Set([id]));
    return get();
  }

  function removeLink(id, expectedUrl) {
    const node = requireNode(id);
    if (node.kind !== 'link') throw problem(400, 'Выбери веб-ссылку.');
    if (readLinkUrl(expectedUrl) !== node.url) throw problem(409, 'Ссылка изменилась. Обнови канвас.');
    forgetNodes(new Set([id]));
    return get();
  }

  function exportCanvas(base = 'http://127.0.0.1:4322') {
    const byId = new Map(state.nodes.map((item) => [item.id, item]));
    const depth = ({ parentId }) => parentId ? 1 + depth(byId.get(parentId)) : 0;
    const nodes = state.nodes.filter(node => !node.hidden).sort((a, b) => depth(a) - depth(b)).map((item) => {
      let { x, y } = item;
      for (let parentId = item.parentId; parentId;) {
        const parent = byId.get(parentId);
        x += parent.x;
        y += parent.y;
        parentId = parent.parentId;
      }
      const shape = {
        id: item.id, x: Math.round(x), y: Math.round(y),
        width: Math.round(item.width),
        height: Math.round(item.archived && item.artifactPath ? Math.max(item.height, 220) : item.height),
      };
      if (isCanvasColor(item.color)) shape.color = item.color;
      if (item.kind === 'sticky') return { ...shape, type: 'text', text: item.text };
      if (item.kind === 'link') return { ...shape, type: 'link', url: item.url };
      if (item.kind === 'workspace') {
        return { ...shape, type: 'link', url: new URL(workspacePageURL(item.targetWorkspaceId), base).href };
      }
      const file = item.archived && item.artifactPath ? item.artifactPath : item.path;
      if (item.kind === 'chat' && !file) return { ...shape, type: 'text', text: `Чат Codex: ${item.title}` };
      return item.kind === 'frame' || item.kind === 'folder'
        ? { ...shape, type: 'group', label: item.title }
        : { ...shape, type: 'file', file };
    });
    const allowedSides = ['top', 'right', 'bottom', 'left'];
    const edges = state.edges.map(({ id, source, target, sourceHandle, targetHandle, label, color }) => {
      const item = { id, fromNode: source, toNode: target, toEnd: 'arrow' };
      if (isCanvasColor(color)) item.color = color;
      if (allowedSides.includes(sourceHandle)) item.fromSide = sourceHandle;
      if (allowedSides.includes(targetHandle)) item.toSide = targetHandle;
      if (label) item.label = label;
      return item;
    });
    return { nodes, edges };
  }

  return {
    get, create, syncFolder, hydrateThread, checkChatFork, forkChat, update, setNodeColors, setNodeVisibility, setEdges, appendMessage, saveChatTranscript, archiveChat, getArtifact,
    exportCanvas, getChatImageFolder, getCanvasFile, getReferencePath, getFolderPath, forgetFolder, getTrashFilePath, forgetFile, removeWorkspaceLink, removeLink,
    getTrashChat, forgetChatFiles,
    isThreadRemoved: threadId => state.removedThreadIds?.includes(threadId) ?? false,
    getMarkdown, saveMarkdown, getMarkdownFile: getEditableMarkdownFile,
    getNode: (id) => structuredClone(requireNode(id)),
    hasThread: (threadId) => state.nodes.some(node => node.kind === 'chat' && node.threadId === threadId),
    chatThreads: () => state.nodes.filter(node => node.kind === 'chat' && node.threadId && !node.archived)
      .map(({ id, kind, threadId }) => ({ id, kind, threadId })),
    getChatFolder: (id) => expectPath(chatFolder(requireChat(id)), true),
    getChatTranscriptFolder: (id) => expectPath(chatTranscriptFolder(requireChat(id)), true),
  };
}
