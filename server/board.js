import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  fstatSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { chatPresets } from '../src/chat-presets.js';
import {
  decodeMarkdown, maxMarkdownBytes, readMarkdownFile, vaultMarkdownPath, vaultMarkdownPrefix, vaultPathKey,
} from './canvas-items.js';

const stateFileName = '.codex-canvas.json';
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
]);
const canvasFileKinds = new Set(['sticky', 'markdown', 'image']);
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']);
const stickerColors = new Set(['1', '2', '3', '4', '5', '6', null]);

function problem(status, message) {
  return Object.assign(new Error(message), { status });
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

function imageFolder(node) {
  return path.join(path.dirname(node.path), `chat-images-${node.id}`);
}

function markdownImage({ name, path: relativePath }) {
  const alt = name.replace(/\s+/gu, ' ').replace(/[\[\]\\]/g, '\\$&');
  const link = relativePath.split('/').map((segment) => encodeURIComponent(segment)
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
  return `![${alt}](${link})`;
}

export function createBoard(directory) {
  mkdirSync(directory, { recursive: true });
  const root = realpathSync(directory);
  const statePath = path.join(root, stateFileName);
  const storedState = statIfExists(statePath);
  if (storedState && !storedState.isFile()) {
    throw new Error('Файл состояния канваса должен быть обычным файлом.');
  }
  let state = storedState
    ? JSON.parse(readFileSync(statePath, 'utf8'))
    : { nodes: [], edges: [] };
  if (!Array.isArray(state.nodes) || !Array.isArray(state.edges)) {
    throw new Error('Файл состояния канваса повреждён.');
  }

  function get() {
    return { root, ...structuredClone(state) };
  }

  function commit(next) {
    replaceFile(statePath, JSON.stringify(next, null, 2));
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

  function expectPath(relativePath, isDirectory) {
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
    return fullPath;
  }

  function requireNode(id) {
    const node = state.nodes.find((item) => item.id === id);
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

  function getEditableMarkdownFile(id) {
    if (id.startsWith(vaultMarkdownPrefix)) {
      const relativePath = vaultMarkdownPath(id);
      if (!relativePath) throw problem(404, 'Редактируемый Markdown-файл не найден.');
      const key = vaultPathKey(path.resolve(root, relativePath));
      const reserved = state.nodes.some(node => [node.path, node.artifactPath].some(file =>
        typeof file === 'string' && vaultPathKey(path.resolve(root, file)) === key));
      if (reserved) throw problem(404, 'Редактируемый Markdown-файл не найден.');
      return { relativePath, absolutePath: expectPath(relativePath, false) };
    }
    const node = requireNode(id);
    const archivedChat = node.kind === 'chat' && node.archived;
    const relativePath = archivedChat ? node.artifactPath : node.kind === 'markdown' ? node.path : null;
    if (typeof relativePath !== 'string' || path.isAbsolute(relativePath) || !/\.(md|markdown)$/iu.test(relativePath)) {
      throw problem(404, 'Редактируемый Markdown-файл не найден.');
    }
    const absolutePath = expectPath(relativePath, false);
    const key = vaultPathKey(absolutePath);
    const transcript = state.nodes.some(item => item.kind === 'chat' && typeof item.path === 'string'
      && vaultPathKey(path.resolve(root, item.path)) === key);
    if (transcript) throw problem(404, 'Редактируемый Markdown-файл не найден.');
    return { relativePath, absolutePath };
  }

  function getMarkdown(id) {
    const { relativePath, absolutePath } = getEditableMarkdownFile(id);
    const { bytes } = readMarkdownFile(absolutePath);
    return { path: relativePath, markdown: decodeMarkdown(bytes, { ignoreBOM: true }), version: markdownVersion(bytes) };
  }

  function saveMarkdown(id, { markdown, version }) {
    const text = readNoteText(markdown);
    if (!text.isWellFormed() || typeof version !== 'string' || !/^[a-f0-9]{64}$/u.test(version)) {
      throw problem(400, 'Не удалось прочитать текст или версию Markdown-файла.');
    }
    const { relativePath, absolutePath } = getEditableMarkdownFile(id);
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

  function getChatImageFolder(id) {
    const node = requireChat(id);
    expectPath(path.dirname(node.path), true);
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
    const folderName = path.basename(folder);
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
      expectPath(path.join(folder, filename), false);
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

  function availablePath(folder, title, kind, currentPath, titleSuffix = '', imageExtension) {
    const baseName = fileName(title, itemDefaults.get(kind).title);
    const name = titleSuffix ? Array.from(baseName).slice(0, 54).join('') + titleSuffix : baseName;
    const extension = kind === 'frame' ? '' : kind === 'image' ? imageExtension : '.md';
    const currentInfo = currentPath ? statIfExists(absolute(currentPath)) : null;
    for (let suffix = 1; ; suffix += 1) {
      const candidateName = suffix === 1 ? name : `${name} ${suffix}`;
      const candidate = path.join(folder, candidateName + extension);
      if (candidate === currentPath) return candidate;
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
    const { kind, parentId = null, chatPreset } = input;
    const defaults = itemDefaults.get(kind);
    if (!defaults) throw problem(400, 'Неизвестный тип карточки.');
    const preset = kind === 'chat' && chatPresets.find(option => option.id === chatPreset);
    if (chatPreset !== undefined && !preset) throw problem(400, 'Неизвестный пресет чата.');
    const title = readTitle(input.title ?? defaults.title);
    const geometry = readGeometry(input, { x: 0, y: 0, ...defaults });
    let content;
    if (kind === 'image') {
      if (!imageExtensions.has(input.extension) || !Buffer.isBuffer(input.bytes) || !input.bytes.length) {
        throw problem(400, 'Не удалось прочитать изображение.');
      }
      content = input.bytes;
    } else if (kind === 'sticky' || kind === 'markdown') {
      content = readNoteText(kind === 'sticky' ? input.text ?? '' : input.text);
    } else if (kind === 'chat') {
      content = '# Переписка\n';
    }
    const folder = parentFolder(parentId);
    const relativePath = availablePath(folder, title, kind, undefined, '', input.extension);
    const node = { id: randomUUID(), kind, title, parentId, ...geometry, path: relativePath };
    if (kind === 'sticky') node.text = content;
    if (kind === 'chat') Object.assign(node, { archived: false, messages: [] });
    if (preset) node.runDefaults = { model: preset.model, effort: preset.effort };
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
    const archive = path.join(folder, archiveDirectory);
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

  function cleanArchiveFolders(created) {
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
        if (!sameFile || move.source.toLowerCase() !== move.destination.toLowerCase()) {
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
    const folder = parentFolder(node.parentId);
    expectPath(folder, true);
    const priorArtifact = findArtifact(node);
    const storedInArchive = path.dirname(node.path) === path.join(folder, archiveDirectory);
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
      const archive = getArchiveFolder(folder, created);
      const transcriptPath = storedInArchive ? node.path : availablePath(archive, node.title, 'chat', node.path);
      const updated = { ...node, path: transcriptPath, archived: true, artifactPath };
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
      cleanArchiveFolders(created);
      throw error;
    } finally {
      if (temporaryFile && statIfExists(temporaryFile)) unlinkSync(temporaryFile);
    }
  }

  function archiveChat(id, { markdown, formatVersion } = {}) {
    const node = requireChat(id);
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
    const title = patch.title === undefined ? node.title : readTitle(patch.title);
    const parentId = patch.parentId === undefined ? node.parentId : patch.parentId;
    const updated = { ...node, title, parentId, ...readGeometry(patch, node) };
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
    if (patch.color !== undefined) {
      if (node.kind !== 'sticky' || !stickerColors.has(patch.color)) {
        throw problem(400, 'Выбери цвет стикера из палитры.');
      }
      if (patch.color === null) delete updated.color;
      else updated.color = patch.color;
    }

    let previousText;
    if (patch.text !== undefined) {
      if (node.kind !== 'sticky') throw problem(400, 'В карточке можно редактировать только текст стикера.');
      updated.text = readNoteText(patch.text);
      previousText = readFileSync(expectPath(node.path, false));
    }
    const created = [];
    const completed = [];
    let textFile;
    try {
      const moves = [];
      if (title !== node.title || parentId !== node.parentId) {
        const folder = parentFolder(parentId, id);
        const storedInArchive = node.kind === 'chat'
          && path.dirname(node.path) === path.join(parentFolder(node.parentId), archiveDirectory);
        const noteFolder = storedInArchive ? getArchiveFolder(folder, created) : folder;
        const extension = node.kind === 'image' ? path.extname(node.path) : undefined;
        updated.path = availablePath(noteFolder, title, node.kind, node.path, '', extension);
        if (updated.path !== node.path) {
          moves.push({
            source: expectPath(node.path, node.kind === 'frame'),
            destination: absolute(updated.path),
          });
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
      const directoryPrefix = `${node.path}${path.sep}`;
      const nodes = state.nodes.map((item) => {
        if (item.id === id) return updated;
        if (node.kind === 'frame' && moves.length && item.path?.startsWith(directoryPrefix)) {
          const descendant = { ...item, path: path.join(updated.path, item.path.slice(directoryPrefix.length)) };
          if (item.artifactPath?.startsWith(directoryPrefix)) {
            if (statIfExists(absolute(item.artifactPath))) {
              descendant.artifactPath = path.join(updated.path, item.artifactPath.slice(directoryPrefix.length));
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
      commit({ ...state, nodes });
    } catch (error) {
      if (textFile) replaceFile(textFile, previousText);
      undoMoves(completed);
      cleanArchiveFolders(created);
      throw error;
    }
    return structuredClone(updated);
  }

  function appendMessage(id, message) {
    const node = requireChat(id);
    const { role, text = '', images = [] } = message;
    if (!['user', 'assistant'].includes(role) || typeof text !== 'string') {
      throw problem(400, 'Неверный формат сообщения.');
    }
    const attachments = readChatImages(node, images);
    if (!text.trim() && !attachments.length) {
      throw problem(400, 'Сообщение должно содержать текст или изображение.');
    }
    const entry = { role, text };
    if (attachments.length) entry.images = attachments;
    const updated = { ...node, messages: [...node.messages, entry] };
    const nodes = state.nodes.map((item) => item.id === id ? updated : item);
    const content = [text, ...attachments.map(markdownImage)].filter(Boolean).join('\n\n');
    const note = openSync(expectPath(node.path, false), 'a');
    try {
      const { size } = fstatSync(note);
      try {
        const author = role === 'user' ? 'Вы' : 'Codex';
        appendFileSync(note, `\n## ${author}\n\n${content}\n`, 'utf8');
        commit({ ...state, nodes });
      } catch (error) {
        ftruncateSync(note, size);
        throw error;
      }
    } finally {
      closeSync(note);
    }
    return structuredClone(updated);
  }

  function setEdges(value) {
    if (!Array.isArray(value)) throw problem(400, 'Ожидался список связей.');
    const existing = new Set(state.nodes.map((item) => item.id));
    const ids = new Set();
    const edges = value.map((edge) => {
      const { id, source, target, sourceHandle, targetHandle, label } = edge ?? {};
      if (typeof id !== 'string' || !id || ids.has(id) || !existing.has(source) || !existing.has(target)) {
        throw problem(400, 'Связь должна соединять существующие карточки.');
      }
      ids.add(id);
      const result = { id, source, target };
      if (typeof sourceHandle === 'string') result.sourceHandle = sourceHandle;
      if (typeof targetHandle === 'string') result.targetHandle = targetHandle;
      if (typeof label === 'string') result.label = label;
      return result;
    });
    commit({ ...state, edges });
    return get();
  }

  function exportCanvas() {
    const byId = new Map(state.nodes.map((item) => [item.id, item]));
    const depth = ({ parentId }) => parentId ? 1 + depth(byId.get(parentId)) : 0;
    const nodes = [...state.nodes].sort((a, b) => depth(a) - depth(b)).map((item) => {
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
      if (item.kind === 'sticky') {
        return { ...shape, type: 'text', text: item.text, ...(item.color ? { color: item.color } : {}) };
      }
      const file = item.archived && item.artifactPath ? item.artifactPath : item.path;
      return item.kind === 'frame'
        ? { ...shape, type: 'group', label: item.title }
        : { ...shape, type: 'file', file: file.split(path.sep).join('/') };
    });
    const allowedSides = ['top', 'right', 'bottom', 'left'];
    const edges = state.edges.map(({ id, source, target, sourceHandle, targetHandle, label }) => {
      const item = { id, fromNode: source, toNode: target, toEnd: 'arrow' };
      if (allowedSides.includes(sourceHandle)) item.fromSide = sourceHandle;
      if (allowedSides.includes(targetHandle)) item.toSide = targetHandle;
      if (label) item.label = label;
      return item;
    });
    return { nodes, edges };
  }

  for (const node of state.nodes.filter(item => item.kind === 'chat' && item.archived && item.artifactPath)) {
    try {
      const folder = parentFolder(node.parentId);
      if (path.dirname(node.path) !== path.join(folder, archiveDirectory) && findArtifact(node)) {
        arrangeArchive(node, { reuse: true });
      }
    } catch (error) {
      // Migration is best effort. A moved or conflicting file must not prevent the board from opening.
      console.warn('Не удалось перенести архив чата:', error.message);
    }
  }

  return {
    get, create, update, setEdges, appendMessage, archiveChat, getArtifact, exportCanvas, getChatImageFolder, getCanvasFile,
    getMarkdown, saveMarkdown, getMarkdownFile: getEditableMarkdownFile,
    getNode: (id) => structuredClone(requireNode(id)),
    getChatFolder: (id) => expectPath(parentFolder(requireChat(id).parentId), true),
    getChatTranscriptFolder: (id) => expectPath(path.dirname(requireChat(id).path), true),
  };
}
