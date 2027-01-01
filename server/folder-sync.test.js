import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { seedLegacyChat, tryFileSymlink } from '../tests/fs-fixtures.js';
import { createBoard, stateFileName } from './board.js';
import { createWorkspaceRegistry } from './workspaces.js';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-folder-sync-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('Folder sync nests visible items without duplicating or moving existing cards', t => {
  const root = fixture(t);
  const board = createBoard(root);
  const frame = board.create({ kind: 'frame', title: 'Frame', x: 40, y: 40, width: 900, height: 600 });
  const sticky = board.create({ kind: 'sticky', title: 'Sticky', text: 'Keep me', x: 40, y: 700 });
  board.setEdges([{ id: 'existing', source: frame.id, target: sticky.id }]);
  mkdirSync(join(root, 'Folder'));
  writeFileSync(join(root, 'Folder', 'nested.md'), '# Nested');
  writeFileSync(join(root, 'Notes.md'), '# Existing notes');
  writeFileSync(join(root, 'Photo.webp'), 'image bytes');
  writeFileSync(join(root, 'file.csv'), 'a,b');
  for (const hidden of ['node_modules', '.git', 'chat_archive', 'chat-images-123', 'private']) mkdirSync(join(root, hidden));
  const supportsSymlinks = tryFileSymlink(t, join(root, 'File.csv'), join(root, 'symlink.csv'));
  const before = readdirSync(root).sort();
  const options = { excludedRoots: [join(root, 'private')] };
  const state = board.syncFolder(options);
  assert.deepEqual(readdirSync(root).sort(), before);
  assert.deepEqual(board.getNode(frame.id), frame);
  assert.deepEqual(board.getNode(sticky.id), sticky);
  assert.deepEqual(state.edges, [{ id: 'existing', source: frame.id, target: sticky.id }]);
  assert.deepEqual(state.nodes.filter(node => node.imported).map(({ path, kind }) => [path, kind]).sort(), [
    ['Folder', 'frame'], ['Folder/nested.md', 'markdown'], ['Notes.md', 'markdown'], ['Photo.webp', 'image'], ['file.csv', 'file'],
  ]);
  for (const node of state.nodes.filter(node => node.imported)) {
    for (const other of state.nodes.filter(other => other !== node && other.parentId === node.parentId)) {
      assert.ok(node.x + node.width <= other.x || other.x + other.width <= node.x
        || node.y + node.height <= other.y || other.y + other.height <= node.y, `${node.title} overlaps ${other.title}`);
    }
  }
  const note = state.nodes.find(node => node.path === 'Notes.md');
  const file = state.nodes.find(node => node.path === 'file.csv');
  const folder = state.nodes.find(node => node.path === 'Folder');
  assert.equal(board.getMarkdown(note.id).markdown, '# Existing notes');
  assert.throws(() => board.update(folder.id, { parentId: frame.id }), /рамку/u);
  assert.throws(() => board.update(file.id, { title: 'Renamed' }), /Finder/u);
  const moved = board.update(note.id, { x: 2500, y: 600, width: 360 });
  assert.equal(moved.path, 'Notes.md');
  const nested = state.nodes.find(node => node.path === 'Folder/nested.md');
  assert.equal(board.getFolderPath(folder.id), join(root, 'Folder'));
  assert.equal(nested.parentId, folder.id);
  assert.ok(folder.width > nested.x + nested.width && folder.height > nested.y + nested.height);
  assert.deepEqual(board.syncFolder(options).nodes, board.get().nodes);
  assert.deepEqual(createBoard(root).syncFolder(options), board.get());
  unlinkSync(join(root, 'file.csv'));
  if (supportsSymlinks) tryFileSymlink(t, join(root, 'Notes.md'), join(root, 'file.csv'));
  assert.throws(() => board.getReferencePath(file.id), /перемещены/u);
});

test('Legacy folder cards become nested frames with stable IDs and links', t => {
  const root = fixture(t);
  mkdirSync(join(root, 'Parent', 'Child', 'Grandchild'), { recursive: true });
  mkdirSync(join(root, 'Sibling'));
  writeFileSync(join(root, 'Parent', 'Child', 'Grandchild', 'Note.md'), '# Contents');
  const parent = { id: 'existing', kind: 'folder', title: 'Parent', imported: true, path: 'Parent',
    parentId: null, x: 40, y: 40, width: 260, height: 110 };
  const sibling = { ...parent, id: 'sibling', title: 'Sibling', path: 'Sibling', x: 410 };
  const edges = [{ id: 'connection', source: parent.id, target: sibling.id }];
  const board = createBoard(root, { initialState: JSON.stringify({ nodes: [parent, sibling], edges }) });
  const state = board.syncFolder({ threads: [{ id: 'nested-chat', title: 'Chat', folder: 'Parent/Child' }] });
  const byPath = new Map(state.nodes.map(node => [node.path, node]));
  const child = byPath.get('Parent/Child');
  const grandchild = byPath.get('Parent/Child/Grandchild');
  assert.equal(byPath.get('Parent').id, parent.id);
  assert.equal(byPath.get('Sibling').id, sibling.id);
  assert.equal(child.parentId, parent.id);
  assert.equal(grandchild.parentId, child.id);
  assert.equal(byPath.get('Parent/Child/Grandchild/Note.md').parentId, grandchild.id);
  const chat = state.nodes.find(node => node.threadId === 'nested-chat');
  assert.equal(chat.parentId, child.id);
  assert.equal(board.getChatFolder(chat.id), join(root, 'Parent', 'Child'));
  assert.deepEqual(state.edges, edges);
  assert.equal(board.exportCanvas().nodes.find(node => node.id === parent.id).type, 'group');
  assert.deepEqual(board.syncFolder(), state);
});

test('Board reload accepts legacy native separators in nested files and chat metadata', t => {
  const root = fixture(t);
  const board = createBoard(root);
  const frame = board.create({ kind: 'frame', title: 'Outer' });
  const child = board.create({ kind: 'frame', title: 'Inner', parentId: frame.id });
  const note = board.create({ kind: 'markdown', title: 'Note', text: 'Nested note', parentId: child.id });
  const chat = seedLegacyChat(root, { title: 'Chat', parentId: child.id, imported: true, archived: true,
    threadId: 'existing-chat', workingDirectory: 'Outer/Inner', path: 'Outer/Inner/chat_archive/Chat.md',
    artifactPath: 'Outer/Inner/Chat.md' });
  writeFileSync(join(root, chat.artifactPath), '# Summary\n');

  const statePath = join(root, stateFileName);
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  for (const node of state.nodes) {
    for (const key of ['path', 'workingDirectory', 'artifactPath']) {
      if (typeof node[key] === 'string') node[key] = node[key].replaceAll('/', sep);
    }
  }
  writeFileSync(statePath, JSON.stringify(state));

  const reloaded = createBoard(root);
  assert.equal(reloaded.getNode(note.id).path, 'Outer/Inner/Note.md');
  assert.equal(reloaded.getNode(chat.id).workingDirectory, 'Outer/Inner');
  assert.equal(reloaded.getNode(chat.id).path, 'Outer/Inner/chat_archive/Chat.md');
  assert.equal(reloaded.getNode(chat.id).artifactPath, 'Outer/Inner/Chat.md');
  assert.equal(reloaded.getChatFolder(chat.id), join(root, 'Outer', 'Inner'));
  assert.equal(reloaded.getArtifact(chat.id).markdown, '# Summary\n');
  assert.equal(reloaded.syncFolder().nodes.length, state.nodes.length);
  reloaded.update(frame.id, { title: 'Moved' });
  assert.equal(reloaded.getNode(note.id).path, 'Moved/Inner/Note.md');
  assert.equal(reloaded.getNode(chat.id).workingDirectory, 'Moved/Inner');
  assert.equal(reloaded.getNode(chat.id).artifactPath, chat.artifactPath.replace('Outer/', 'Moved/'));
});

test('Trashing a folder removes its canvas subtree and registrations only after a successful move', t => {
  const root = fixture(t);
  const vault = join(root, 'Vault');
  const child = join(vault, 'Child');
  const moved = join(root, 'Trashed');
  mkdirSync(join(child, 'Nested'), { recursive: true });
  writeFileSync(join(child, 'Nested', 'Keep.md'), '# Recoverable');
  writeFileSync(join(vault, 'Sibling.md'), '# Keep on canvas');
  const registry = createWorkspaceRegistry(vault, join(root, 'Boards'));
  const { board, running } = registry.open('default');
  const registration = registry.attach(join(child, 'Nested'));
  const state = board.syncFolder();
  const frame = state.nodes.find(node => node.path === 'Child');
  const sibling = state.nodes.find(node => node.path === 'Sibling.md');
  board.setEdges([{ id: 'link', source: frame.id, target: sibling.id }]);
  const move = path => renameSync(path, moved);
  assert.throws(() => registry.trash('default', move), /нельзя удалить/u);
  running.set('active', null);
  assert.throws(() => registry.trash('default', move, frame.id), /Codex/u);
  running.clear();
  assert.throws(() => registry.trash('default', () => { throw Error('Trash unavailable'); }, frame.id), /Trash unavailable/u);
  assert.ok(existsSync(child));
  assert.equal(board.get().edges.length, 1);
  registry.trash('default', move, frame.id);
  assert.deepEqual(board.syncFolder().nodes, [sibling]);
  assert.deepEqual(board.get().edges, []);
  assert.equal(readFileSync(join(moved, 'Nested', 'Keep.md'), 'utf8'), '# Recoverable');
  assert.throws(() => registry.open(registration.id), /не найдена/u);
  const standalone = join(root, 'Standalone');
  mkdirSync(standalone);
  const folder = registry.attach(standalone);
  registry.trash(folder.id, path => renameSync(path, join(root, 'Standalone Trashed')));
  assert.ok(!registry.list().some(item => item.id === folder.id));
});

test('Chat history is loaded in memory and only an explicit save creates a Markdown snapshot', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'Existing.md'), '# Original file');
  const board = createBoard(root);
  const threads = [
    { id: 'chat-one', title: 'Existing', folder: '', preview: 'A project conversation' },
    { id: 'chat-one', title: 'Existing', folder: '' },
    { id: 'chat-two', title: 'Nested', folder: 'Child' },
  ];
  const before = readdirSync(root).sort();
  const sync = board.syncFolder({ threads });
  assert.deepEqual(readdirSync(root).sort(), before);
  const chats = sync.nodes.filter(node => node.kind === 'chat');
  assert.equal(chats.length, 1);
  const [chat] = chats;
  assert.equal(chat.deferredHistory, true);
  assert.equal(chat.preview, 'A project conversation');
  assert.equal(chat.path, undefined);
  assert.equal(board.getChatFolder(chat.id), root);
  assert.equal(board.exportCanvas().nodes.find(node => node.id === chat.id).type, 'text');
  board.update(chat.id, { x: 123, y: 456 });
  // Keep the stale note's path reserved when saving a separate transcript.
  unlinkSync(join(root, 'Existing.md'));
  const hydrated = board.hydrateThread(chat.id, [{ role: 'user', text: 'Hello' }]);
  assert.equal(hydrated.deferredHistory, undefined);
  assert.equal(hydrated.path, undefined);
  assert.equal(hydrated.x, 123);
  assert.equal(hydrated.messages[0].text, 'Hello');
  assert.deepEqual(board.hydrateThread(chat.id, []), hydrated);
  assert.equal(board.syncFolder({ threads }).nodes.length, 2);
  assert.equal(board.get().nodes.filter(node => node.kind === 'chat').length, 1);
  const snapshot = board.saveChatTranscript(chat.id);
  assert.equal(snapshot.path, 'Existing 2.md');
  board.appendMessage(chat.id, { role: 'assistant', text: 'Answer' });
  const markdown = readFileSync(join(root, snapshot.path), 'utf8');
  assert.match(markdown, /Hello/u);
  assert.doesNotMatch(markdown, /Answer/u);
  const persisted = readFileSync(join(root, stateFileName), 'utf8');
  assert.doesNotMatch(persisted, /Hello|Answer|A project conversation/u);
  const reopened = createBoard(root);
  assert.equal(reopened.getNode(chat.id).deferredHistory, true);
  assert.equal(reopened.getNode(chat.id).path, undefined);
});

test('Legacy transcripts stay in place and stored attachments match their native turn', t => {
  const root = fixture(t);
  const chat = seedLegacyChat(root, { threadId: 'legacy-thread', messages: [{ role: 'user', text: 'Old question' }] });
  const transcript = readFileSync(join(root, chat.path), 'utf8');
  const board = createBoard(root);
  const oldMessage = { role: 'user', text: 'Old question', turnId: 'old-turn' };
  board.hydrateThread(chat.id, [oldMessage]);
  board.update(chat.id, { title: 'Updated title' });
  const image = { name: 'plot.png', path: `chat-images-${chat.id}/plot.png` };
  writeFileSync(join(board.getChatImageFolder(chat.id), image.name), 'plot');
  board.appendMessage(chat.id, { role: 'user', text: 'New question', images: [image], turnId: 'new-turn' });
  assert.equal(readFileSync(join(root, chat.path), 'utf8'), transcript);
  assert.equal(board.getNode(chat.id).path, chat.path);
  assert.doesNotMatch(readFileSync(join(root, stateFileName), 'utf8'), /New question/u);
  const reopened = createBoard(root);
  const importedTurn = { role: 'user', text: 'Outside Orbiwise', turnId: 'external-turn' };
  const hydrated = reopened.hydrateThread(chat.id, [oldMessage, importedTurn,
    { role: 'user', text: 'New question\n\n[Изображение]', inputText: 'New question', turnId: 'new-turn' }]);
  assert.deepEqual(hydrated.messages, [oldMessage, importedTurn, { role: 'user', text: 'New question', turnId: 'new-turn', images: [image] }]);
});
