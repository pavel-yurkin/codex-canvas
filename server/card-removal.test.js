import assert from 'node:assert/strict';
import {
  existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from './board.js';
import { createWorkspaceRegistry } from './workspaces.js';
import { seedLegacyChat, tryFileSymlink } from '../tests/fs-fixtures.js';

function fixture(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'orbis-remove-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const registry = createWorkspaceRegistry(join(directory, 'Vault'), join(directory, 'Boards'));
  const trash = join(directory, 'Trash');
  return { ...registry.open('default'), registry, trash, move: file => renameSync(file, trash) };
}

test('Hiding files and chats preserves their identities and contents across refresh and restart', t => {
  const { root, board } = fixture(t);
  const sticky = board.create({ kind: 'sticky', text: 'Keep', x: 360, y: 1800, color: '4' });
  const other = board.create({ kind: 'chat' });
  const frame = board.create({ kind: 'frame' });
  writeFileSync(join(root, 'note.md'), 'Keep on disk');
  writeFileSync(join(root, 'file.csv'), 'a,b');
  writeFileSync(join(root, 'photo.png'), 'photo');
  const threads = [{ id: 'existing', title: 'Imported chat', folder: '' }];
  const { nodes } = board.syncFolder({ threads });
  const ids = nodes.filter(node => node.id !== other.id && node.id !== frame.id).map(node => node.id);
  const retained = { id: 'keep', source: frame.id, target: other.id };
  const edges = [
    retained,
    { id: 'in', source: other.id, target: sticky.id },
    { id: 'out', source: sticky.id, target: frame.id },
  ];
  board.setEdges(edges);
  const result = board.setNodeVisibility(ids, true);
  assert.deepEqual(result.nodes, nodes.map(node => ids.includes(node.id) ? { ...node, hidden: true } : node));
  assert.deepEqual(result.edges, [retained]);
  assert.throws(() => board.setEdges(edges), { status: 400 });
  const reopened = createBoard(root);
  assert.deepEqual(reopened.syncFolder({ threads }), result);
  const exported = reopened.exportCanvas();
  assert.deepEqual(exported.nodes.map(node => node.id), [other.id, frame.id]);
  assert.deepEqual(exported.edges.map(edge => edge.id), [retained.id]);
  assert.equal(readFileSync(join(root, sticky.path), 'utf8'), 'Keep');
  assert.equal(readFileSync(join(root, 'note.md'), 'utf8'), 'Keep on disk');
  assert.equal(existsSync(join(root, 'Imported chat.md')), false);
  writeFileSync(join(root, 'new.csv'), 'new');
  const added = reopened.syncFolder({ threads }).nodes.find(node => node.path === 'new.csv');
  assert.ok(added.y < sticky.y, 'Hidden cards do not push newly synced files down');
  const restored = reopened.setNodeVisibility(ids, false);
  assert.deepEqual(restored.nodes, [...nodes, added]);
  assert.deepEqual(restored.edges, [retained]);
  assert.deepEqual(createBoard(root).syncFolder({ threads }), restored);
});

test('Visibility changes reject invalid selections atomically', t => {
  const { board, root, registry } = fixture(t);
  const sticky = board.create({ kind: 'sticky' });
  const frame = board.create({ kind: 'frame' });
  const link = registry.addWorkspaceLink('default', { title: 'Child' });
  const before = board.setEdges([{ id: 'linked', source: sticky.id, target: frame.id }]);
  for (const ids of [null, [], [sticky.id, sticky.id], [sticky.id, link.id], [sticky.id, frame.id]]) {
    assert.throws(() => board.setNodeVisibility(ids, true), { status: 400 });
  }
  assert.throws(() => board.setNodeVisibility([sticky.id, 'missing'], true), { status: 404 });
  assert.throws(() => board.setNodeVisibility([sticky.id], 'false'), { status: 400 });
  assert.deepEqual(createBoard(root).get(), before);
});

test('Sending an unrelated file to Trash during a Codex request updates overlapping boards and rolls back on failure', t => {
  const { board, registry, root, trash, move } = fixture(t);
  const frame = board.create({ kind: 'frame', title: 'Child' });
  const child = registry.open(registry.attach(join(root, frame.path)).id);
  const note = child.board.create({ kind: 'markdown', title: 'Report', text: '# Recoverable' });
  const keep = child.board.create({ kind: 'sticky', title: 'Keep', text: 'Unchanged' });
  const chat = child.board.create({ kind: 'chat' });
  const file = board.syncFolder().nodes.find(node => node.title === note.title);
  const parentBefore = board.setEdges([{ id: 'parent', source: file.id, target: frame.id }]);
  const source = { id: 'source', source: keep.id, target: chat.id };
  const childBefore = child.board.setEdges([source, { id: 'child', source: keep.id, target: note.id }]);
  const send = callback => registry.trashFile('default', callback, file.id, file.path);
  child.running.set(chat.id, { sources: [keep] });
  assert.throws(() => send(() => { throw Error('Trash unavailable'); }), /Trash unavailable/u);
  assert.deepEqual(board.get(), parentBefore);
  assert.deepEqual(createBoard(child.root).get(), childBefore);
  send(move);
  assert.equal(readFileSync(trash, 'utf8'), '# Recoverable');
  assert.equal(readFileSync(join(child.root, keep.path), 'utf8'), 'Unchanged');
  assert.deepEqual(createBoard(root).syncFolder(), {
    root, nodes: parentBefore.nodes.filter(node => node.id !== file.id), edges: [],
  });
  assert.deepEqual(registry.open(child.id).board.syncFolder(), { root: child.root, nodes: [keep, chat], edges: [source] });
  assert.equal(child.running.has(chat.id), true);
  assert.throws(() => send(move), { status: 404 });
});

test('A file included through a linked frame remains protected after disconnect until the Codex request ends', t => {
  const { board, registry, root, trash, move } = fixture(t);
  const frame = board.create({ kind: 'frame', title: 'Child' });
  const child = registry.open(registry.attach(join(root, frame.path)).id);
  const inputs = child.board.create({ kind: 'frame', title: 'Inputs' });
  const note = child.board.create({ kind: 'markdown', parentId: inputs.id, title: 'Source', text: 'Context' });
  const chat = child.board.create({ kind: 'chat' });
  child.board.setEdges([{ id: 'inputs', source: inputs.id, target: chat.id }]);
  const file = board.syncFolder().nodes.find(node => node.path === `${frame.path}/${note.path}`);
  assert.notEqual(file.id, note.id);
  const send = () => registry.trashFile('default', move, file.id, file.path);
  const turn = { sources: null };
  child.running.set(chat.id, turn);
  const blocked = { status: 409, message: /активного запроса Codex/u };
  assert.throws(send, blocked);
  assert.throws(() => registry.trash('default', move, frame.id), { status: 409 });
  const idleChat = child.board.create({ kind: 'chat' });
  assert.throws(() => registry.trashChat(child.id, move, idleChat.id, {
    path: null, artifactPath: null, threadId: null,
  }), { status: 409 });
  turn.sources = [inputs, note];
  child.board.setEdges([]);
  assert.throws(send, blocked);
  assert.equal(existsSync(trash), false);
  assert.equal(readFileSync(join(child.root, note.path), 'utf8'), 'Context');
  child.running.delete(chat.id);
  send();
  assert.equal(readFileSync(trash, 'utf8'), 'Context');
});

test('Only the requested local file moves, including for sticky notes, images and imported files', t => {
  const { board, root, registry, trash } = fixture(t);
  board.create({ kind: 'sticky', text: 'Sticky' });
  board.create({ kind: 'image', title: 'Photo', extension: '.png', bytes: Buffer.from('image') });
  writeFileSync(join(root, 'data.csv'), 'x,y');
  const { nodes } = board.syncFolder();
  assert.equal(nodes.length, 3);
  for (const node of nodes) {
    const source = join(root, node.path);
    const contents = readFileSync(source);
    registry.trashFile('default', file => renameSync(file, trash + node.id), node.id, node.path);
    assert.equal(existsSync(source), false);
    assert.deepEqual(readFileSync(trash + node.id), contents);
  }
  assert.deepEqual(board.syncFolder().nodes, []);
});

test('File removal rejects stale paths, directories, symlinks, internal files and chat-owned files', t => {
  const { board, root, registry, move, trash } = fixture(t);
  const remove = (node, path = node.path) => registry.trashFile('default', move, node.id, path);
  const frame = board.create({ kind: 'frame', title: 'Folder' });
  const sticky = board.create({ kind: 'sticky', text: 'Keep' });
  const chat = board.create({ kind: 'chat' });
  assert.throws(() => remove(frame), { status: 400 });
  assert.throws(() => remove(chat), { status: 400 });
  assert.throws(() => remove(sticky, ''), { status: 400 });
  assert.throws(() => remove(sticky, 'other.md'), { status: 409 });
  const file = join(root, sticky.path);
  renameSync(file, file + '.old');
  assert.throws(() => remove(sticky), { status: 409 });
  if (tryFileSymlink(t, file + '.old', file)) {
    assert.throws(() => remove(sticky), { status: 409 });
  }
  for (const title of ['chat_archive', 'chat-images-secret', 'node_modules']) {
    const folder = board.create({ kind: 'frame', title });
    const note = board.create({ kind: 'sticky', parentId: folder.id });
    assert.throws(() => remove(note), { status: 403 });
  }
  const workFolder = join(root, frame.path);
  const transcript = seedLegacyChat(workFolder, { title: 'Thread', path: 'Thread.md' });
  const child = registry.open(registry.attach(workFolder).id);
  const alternate = board.syncFolder().nodes.find(node => node.path === `${frame.path}/${transcript.path}`);
  assert.equal(alternate.kind, 'markdown');
  assert.throws(() => remove(alternate), /принадлежит чату/u);
  child.board.archiveChat(transcript.id, { markdown: '# Summary' });
  assert.throws(() => remove(alternate), /принадлежит чату/u);
  assert.equal(board.getNode(alternate.id).path, alternate.path);
  assert.equal(existsSync(trash), false);
});

test('A nested workspace cannot trash files reserved by a containing workspace', t => {
  const { board, root, registry, move, trash } = fixture(t);
  const archive = board.create({ kind: 'frame', title: 'chat-images-secret' });
  const child = registry.open(registry.attach(join(root, archive.path)).id);
  const note = child.board.create({ kind: 'sticky', text: 'Keep' });
  assert.throws(() => registry.trashFile(child.id, move, note.id, note.path), { status: 403 });
  assert.equal(existsSync(trash), false);
  assert.equal(readFileSync(join(child.root, note.path), 'utf8'), 'Keep');
});
