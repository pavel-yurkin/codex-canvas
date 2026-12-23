import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from './board.js';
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
  symlinkSync(join(root, 'File.csv'), join(root, 'symlink.csv'));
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
  assert.equal(board.getMarkdown(note.id).markdown, '# Existing notes');
  assert.throws(() => board.update(note.id, { parentId: frame.id }), /рамку/u);
  assert.throws(() => board.update(note.id, { title: 'Renamed' }), /Finder/u);
  const moved = board.update(note.id, { x: 2500, y: 600, width: 360 });
  assert.equal(moved.path, 'Notes.md');
  const folder = state.nodes.find(node => node.path === 'Folder');
  const nested = state.nodes.find(node => node.path === 'Folder/nested.md');
  assert.equal(board.getFolderPath(folder.id), join(root, 'Folder'));
  assert.equal(nested.parentId, folder.id);
  assert.ok(folder.width > nested.x + nested.width && folder.height > nested.y + nested.height);
  assert.deepEqual(board.syncFolder(options).nodes, board.get().nodes);
  assert.deepEqual(createBoard(root).syncFolder(options), board.get());
  const file = state.nodes.find(node => node.path === 'file.csv');
  unlinkSync(join(root, 'file.csv'));
  symlinkSync(join(root, 'Notes.md'), join(root, 'file.csv'));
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
  running.add('active');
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

test('Chats are added without transcript files; hydration is idempotent and keeps existing files', t => {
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
  // Even a previously synced file removed outside the canvas retains its path
  // reservation, so hydration must not reuse it.
  unlinkSync(join(root, 'Existing.md'));
  const hydrated = board.hydrateThread(chat.id, [{ role: 'user', text: 'Hello' }]);
  assert.equal(hydrated.deferredHistory, undefined);
  assert.equal(hydrated.path, 'Existing 2.md');
  assert.equal(hydrated.x, 123);
  assert.match(readFileSync(join(root, hydrated.path), 'utf8'), /Hello/u);
  assert.deepEqual(board.hydrateThread(chat.id, []), hydrated);
  board.appendMessage(chat.id, { role: 'assistant', text: 'Answer' });
  assert.match(readFileSync(join(root, hydrated.path), 'utf8'), /Answer/u);
  assert.equal(board.syncFolder({ threads }).nodes.length, 2);
  assert.equal(board.get().nodes.filter(node => node.kind === 'chat').length, 1);
});
