import assert from 'node:assert/strict'
import {
  mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard, stateFileName } from '../server/board.js'
import { tryFileSymlink } from './fs-fixtures.js'

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orbis-fork-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, board: createBoard(root) }
}

function attachment(board, chat) {
  const folder = board.getChatImageFolder(chat.id)
  writeFileSync(join(folder, 'photo.png'), 'original')
  return { name: 'Photo [1]', path: `chat-images-${chat.id}/photo.png` }
}

test('A chat fork keeps history, options and incoming sources with independent attachments and thread IDs', t => {
  const { root, board } = fixture(t)
  const outer = board.create({ kind: 'frame', title: 'Outer' })
  const inner = board.create({ kind: 'frame', title: 'Inner', parentId: outer.id, x: 28, y: 62 })
  const chat = board.create({
    kind: 'chat', parentId: inner.id, title: 'Chat', color: '3', width: 380, height: 245,
    x: 28, y: 62, chatPreset: 'sol-high', promptTemplate: 'Template',
  })
  const note = board.create({ kind: 'markdown', text: 'Reference' })
  board.update(chat.id, { threadId: 'original' })
  const photo = attachment(board, chat)
  writeFileSync(join(board.getChatImageFolder(chat.id), 'other.txt'), 'unrelated')
  board.appendMessage(chat.id, { role: 'user', text: 'Question', images: [photo] })
  board.appendMessage(chat.id, { role: 'assistant', text: 'Answer' })
  board.appendMessage(chat.id, { role: 'user', images: [photo] })
  const source = board.appendMessage(chat.id, { role: 'assistant', text: 'Latest reply' })
  const incoming = { id: 'in', source: note.id, target: chat.id, label: 'Ref', sourceHandle: 'right', targetHandle: 'left', color: '2' }
  const outgoing = { id: 'out', source: chat.id, target: note.id }
  board.setEdges([incoming, outgoing])
  const { node: fork, frames, edges: added } = board.forkChat(chat.id, { threadId: 'fork', title: 'Branch' })
  assert.notEqual(fork.id, chat.id)
  assert.equal(fork.threadId, 'fork')
  assert.equal(fork.path, undefined)
  assert.equal(fork.x, 436)
  for (const key of ['parentId', 'width', 'height', 'y', 'color', 'runDefaults', 'promptTemplate']) {
    assert.deepEqual(fork[key], source[key])
  }
  assert.equal(board.getNode(inner.id).width, 844)
  assert.equal(board.getNode(outer.id).width, 900)
  assert.deepEqual(frames, [board.getNode(inner.id), board.getNode(outer.id)])
  const { edges } = board.get()
  assert.equal(edges.length, 3)
  assert.deepEqual(added, edges.slice(2))
  assert.deepEqual(edges.slice(0, 2), [incoming, outgoing])
  assert.notEqual(edges[2].id, incoming.id)
  assert.deepEqual(edges[2], { ...incoming, id: edges[2].id, target: fork.id })
  assert.deepEqual(fork.messages, JSON.parse(JSON.stringify(source.messages).replaceAll(chat.id, fork.id)))
  assert.ok(!readdirSync(join(root, 'Outer/Inner')).some(name => name.endsWith('.md')))
  const folder = board.getChatImageFolder(fork.id)
  assert.deepEqual(readdirSync(folder), ['photo.png'])
  assert.equal(readFileSync(join(folder, 'photo.png'), 'utf8'), 'original')
  writeFileSync(join(folder, 'photo.png'), 'edited')
  fork.messages[0].text = 'External edit'
  board.appendMessage(fork.id, { role: 'user', text: 'A new direction' })
  assert.equal(board.getNode(fork.id).messages[0].text, 'Question')
  assert.deepEqual(board.getNode(source.id), source)
  assert.equal(readFileSync(join(board.getChatImageFolder(source.id), 'photo.png'), 'utf8'), 'original')
  const reopened = createBoard(root)
  const threads = ['original', 'fork'].map(id => ({ id, folder: 'Outer/Inner' }))
  const restored = reopened.syncFolder({ threads })
  assert.deepEqual(restored.edges, edges)
  for (const id of [source.id, fork.id]) {
    const saved = restored.nodes.find(node => node.id === id)
    assert.ok(saved.deferredHistory)
    assert.deepEqual(saved.messages ?? [], [])
    assert.equal(saved.threadId, board.getNode(id).threadId)
  }
})

test('Imported chats require hydration and keep the working folder even before frame discovery', t => {
  const { root } = fixture(t)
  mkdirSync(join(root, 'Project'))
  const imported = {
    id: 'imported', kind: 'chat', threadId: 'session', workingDirectory: 'Project', parentId: null,
    imported: true, title: 'Original', x: 10, y: 20, width: 320, height: 240,
    hidden: true, deferredHistory: true, archived: false, messages: [],
  }
  writeFileSync(join(root, stateFileName), JSON.stringify({ nodes: [imported], edges: [] }))
  const board = createBoard(root)
  assert.throws(() => board.checkChatFork(imported.id), { status: 409 })
  board.hydrateThread(imported.id, [{ role: 'user', text: 'Original' }])
  const options = { title: 'Original', threadId: 'new-thread' }
  board.archiveChat(imported.id, { markdown: '# Summary' })
  assert.throws(() => board.forkChat(imported.id, options), { status: 409 })
  board.update(imported.id, { archived: false })
  const { node: fork } = board.forkChat(imported.id, options)
  assert.equal(fork.workingDirectory, 'Project')
  assert.equal(fork.path, undefined)
  assert.equal(fork.artifactPath, undefined)
  assert.equal(fork.hidden, undefined)
  assert.equal(board.getNode(imported.id).hidden, true)
  const { nodes } = board.syncFolder({ threads: [{ id: 'new-thread', folder: 'Project' }] })
  assert.equal(nodes.filter(node => node.threadId === 'new-thread').length, 1)
  assert.equal(board.getNode(fork.id).parentId, nodes.find(node => node.kind === 'frame').id)
  assert.equal(board.getChatFolder(fork.id), join(root, 'Project'))
})

test('Empty local chats split without Codex, while existing conversations require a new thread', t => {
  const { board } = fixture(t)
  const source = board.create({ kind: 'chat', title: 'Source' })
  const options = { title: board.checkChatFork(source.id) }
  assert.equal(options.title, 'Source · копия')
  const { node: branch, frames, edges } = board.forkChat(source.id, options)
  assert.deepEqual([frames, edges], [[], []])
  assert.equal(board.checkChatFork(source.id), 'Source · копия 2')
  assert.equal(branch.x, source.x + source.width + 28)
  assert.equal(branch.threadId, undefined)
  assert.deepEqual(branch.messages, [])
  board.appendMessage(source.id, { role: 'user', text: 'Failed to send' })
  assert.throws(() => board.checkChatFork(source.id), { status: 409 })
  board.update(source.id, { threadId: 'original' })
  assert.throws(() => board.forkChat(source.id, options), { status: 409 })
  assert.throws(() => board.forkChat(source.id, { ...options, threadId: 'original' }), { status: 409 })
  assert.equal(board.get().nodes.length, 2)
})

test('Missing or symlinked attachments block a fork and failed board writes roll back all copies', t => {
  const { board, root } = fixture(t)
  const chat = board.create({ kind: 'chat', title: 'Source' })
  board.update(chat.id, { threadId: 'original' })
  const photo = attachment(board, chat)
  board.appendMessage(chat.id, { role: 'user', text: 'Inspect', images: [photo] })
  const options = { title: 'Fork', threadId: 'independent' }
  const before = board.get()
  board.checkChatFork(chat.id)
  unlinkSync(join(root, photo.path))
  assert.throws(() => board.checkChatFork(chat.id), { status: 409 })
  if (tryFileSymlink(t, join(root, stateFileName), join(root, photo.path))) {
    assert.throws(() => board.forkChat(chat.id, options), { status: 409 })
    unlinkSync(join(root, photo.path))
  }
  writeFileSync(join(root, photo.path), 'restored')
  renameSync(join(root, stateFileName), join(root, 'state.bak'))
  mkdirSync(join(root, stateFileName))
  const files = readdirSync(root, { recursive: true }).sort()
  assert.throws(() => board.forkChat(chat.id, options))
  assert.deepEqual(readdirSync(root, { recursive: true }).sort(), files)
  assert.deepEqual(board.get(), before)
})
