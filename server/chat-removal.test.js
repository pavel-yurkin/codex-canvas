import assert from 'node:assert/strict';
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import test from 'node:test';
import { createBoard } from './board.js';
import { createWorkspaceRegistry } from './workspaces.js';
import { seedLegacyChat, tryFileSymlink } from '../tests/fs-fixtures.js';

function fixture(t, legacyFields) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'orbiwise-chat-removal-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const legacyChat = legacyFields && seedLegacyChat(join(directory, 'Vault'), legacyFields);
  const registry = createWorkspaceRegistry(join(directory, 'Vault'), join(directory, 'Boards'));
  const trash = join(directory, 'Trash');
  const move = source => {
    assert.ok(realpathSync(source).startsWith(directory + sep));
    renameSync(source, trash);
  };
  return { ...registry.open('default'), registry, trash, move, legacyChat };
}

function confirmed(node) {
  return { path: node.path ?? null, artifactPath: node.artifactPath ?? null, threadId: node.threadId ?? null };
}

test('Deleting a chat trashes its transcript, drops its edges and prevents thread reimport after restart', t => {
  const { board, root, registry, move, trash, legacyChat } = fixture(t, {
    title: 'цпт', threadId: 'original', messages: [{ role: 'user', text: 'Question' }],
  });
  const node = board.getNode(legacyChat.id);
  const keep = board.create({ kind: 'sticky', text: 'Context' });
  board.setEdges([{ id: 'context', source: keep.id, target: node.id }]);
  const transcript = readFileSync(join(root, node.path), 'utf8');
  registry.trashChat('default', move, node.id, confirmed(node));
  assert.equal(existsSync(join(root, node.path)), false);
  assert.equal(readFileSync(trash, 'utf8'), transcript);
  assert.equal(readFileSync(join(root, keep.path), 'utf8'), 'Context');
  assert.deepEqual(board.get().edges, []);
  assert.deepEqual(board.get().nodes, [keep]);
  const threads = ['original', 'other'].map(id => ({ id, title: node.title, folder: '' }));
  const reopened = createBoard(root).syncFolder({ threads });
  assert.deepEqual(reopened.nodes.filter(item => item.kind === 'chat').map(item => item.threadId), ['other']);
});

test('Deleting an unopened, hidden Codex chat does not create or move a transcript', t => {
  const { board, root, registry } = fixture(t);
  const threads = [{ id: 'deferred', title: 'Unopened', folder: '' }];
  const [chat] = board.syncFolder({ threads }).nodes;
  assert.equal(chat.deferredHistory, true);
  board.setNodeVisibility([chat.id], true);
  const before = readdirSync(root);
  registry.trashChat('default', () => assert.fail('Unexpected move'), chat.id, confirmed(chat));
  assert.deepEqual(createBoard(root).syncFolder({ threads }).nodes, []);
  assert.deepEqual(readdirSync(root), before);
});

test('An archived chat moves as one recoverable bundle and a failed move restores all files', t => {
  const { board, root, registry, move, trash, legacyChat: chat } = fixture(t, { title: 'Analysis' });
  const image = { name: 'plot.png', path: `chat-images-${chat.id}/plot.png` };
  writeFileSync(join(board.getChatImageFolder(chat.id), image.name), 'plot');
  board.appendMessage(chat.id, { role: 'user', images: [image] });
  const archived = board.archiveChat(chat.id, { markdown: '# Report' });
  const keep = join(root, 'chat_archive', 'other.md');
  writeFileSync(keep, 'Unrelated');
  const files = [archived.path, archived.artifactPath, join(dirname(archived.path), image.path)];
  const unrelated = join(root, dirname(files[2]), 'other.txt');
  writeFileSync(unrelated, 'Keep');
  const contents = files.map(file => readFileSync(join(root, file), 'utf8'));
  const before = board.get();
  const remove = callback => registry.trashChat('default', callback, chat.id, confirmed(archived));
  assert.throws(() => remove(() => { throw Error('Trash unavailable'); }), /Trash unavailable/u);
  assert.deepEqual(board.get(), before);
  assert.deepEqual(files.map(file => readFileSync(join(root, file), 'utf8')), contents);
  remove(move);
  for (const [index, file] of files.entries()) {
    assert.equal(existsSync(join(root, file)), false);
    assert.equal(readFileSync(join(trash, file), 'utf8'), contents[index]);
  }
  assert.equal(readFileSync(keep, 'utf8'), 'Unrelated');
  assert.equal(readFileSync(unrelated, 'utf8'), 'Keep');
  assert.deepEqual(createBoard(root).syncFolder().nodes, []);
});

test('Chat deletion rejects stale confirmations, active runs, non-chats and symlink substitutions', t => {
  const { board, root, registry, move, trash, running, legacyChat: chat } = fixture(t, {});
  const note = board.create({ kind: 'markdown', title: 'Keep', text: 'Unrelated' });
  const remove = expected => registry.trashChat('default', move, chat.id, expected);
  const expected = confirmed(chat);
  for (const change of [{ path: note.path }, { artifactPath: note.path }, { threadId: 'stale' }]) {
    assert.throws(() => remove({ ...expected, ...change }));
  }
  assert.throws(() => registry.trashChat('default', move, note.id, confirmed(note)));
  running.set(chat.id, null);
  assert.throws(() => remove(expected), { status: 409 });
  running.clear();
  const file = join(root, chat.path);
  renameSync(file, file + '.old');
  if (tryFileSymlink(t, join(root, note.path), file)) {
    assert.throws(() => remove(expected));
  }
  assert.equal(readFileSync(join(root, note.path), 'utf8'), 'Unrelated');
  assert.equal(existsSync(trash), false);
  assert.deepEqual(board.getNode(chat.id), chat);
});

test('A child chat and its parent board transcript card are removed together or both restored', t => {
  const { board, root, registry, move, trash } = fixture(t);
  const frame = board.create({ kind: 'frame', title: 'Project' });
  const workFolder = join(root, frame.path);
  const chat = seedLegacyChat(workFolder, { title: 'Child chat' });
  const child = registry.open(registry.attach(workFolder).id);
  const keep = child.board.create({ kind: 'sticky', text: 'Keep' });
  const copy = board.syncFolder().nodes.find(item => item.path === frame.path + '/' + chat.path);
  assert.equal(copy.kind, 'markdown');
  const parentBefore = board.setEdges([{ id: 'parent', source: copy.id, target: frame.id }]);
  const childBefore = child.board.setEdges([{ id: 'child', source: keep.id, target: chat.id }]);
  const remove = callback => registry.trashChat(child.id, callback, chat.id, confirmed(chat));
  assert.throws(() => remove(() => { throw Error('Move failed'); }), /Move failed/u);
  assert.deepEqual(createBoard(root).get(), parentBefore);
  assert.deepEqual(createBoard(child.root).get(), childBefore);
  remove(move);
  assert.ok(existsSync(trash));
  assert.deepEqual(createBoard(root).syncFolder().nodes, parentBefore.nodes.filter(node => node.id !== copy.id));
  assert.deepEqual(board.get().edges, []);
  assert.deepEqual(child.board.get().nodes, [keep]);
  assert.deepEqual(child.board.get().edges, []);
});
