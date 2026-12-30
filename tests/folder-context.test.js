import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createBoard } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'

test('linked folder, file and deferred chat supply scoped context without copying data', async t => {
  const root = mkdtempSync(join(tmpdir(), 'canvas-context-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'Research'))
  writeFileSync(join(root, 'Research', 'secret.txt'), 'not automatically read')
  writeFileSync(join(root, 'data.csv'), 'x,y\n1,2')
  const board = createBoard(root)
  const current = board.create({ kind: 'chat', title: 'Current chat' })
  const { nodes } = board.syncFolder({ threads: [{ id: 'existing', folder: '', title: 'Previous chat' }] })
  const sources = nodes.filter(node => node.imported && node.parentId === null)
  board.setEdges(sources.map(node => ({ id: node.id, source: node.id, target: current.id })))
  const context = await collectLinkedContext(board, current.id, board.getChatFolder(current.id), [], async node => {
    assert.equal(node.threadId, 'existing')
    return [{ role: 'user', text: 'Previous question' }]
  })
  const data = JSON.parse(context.text.split('\n')[1])
  assert.equal(data.sources.find(s => s.kind === 'folder').path, 'Research')
  assert.equal(data.sources.find(s => s.kind === 'file').path, 'data.csv')
  assert.match(data.sources.find(s => s.kind === 'chat').text, /Previous question/u)
  assert.ok(!context.text.includes('not automatically read'))
  assert.equal(board.get().nodes.find(n => n.threadId === 'existing').deferredHistory, true)
})

test('only directly linked small UTF-8 files supply text, binary and large files retain paths', async t => {
  const root = mkdtempSync(join(tmpdir(), 'orbiwise-file-context-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const board = createBoard(root)
  const chat = board.create({ kind: 'chat', title: 'Review' })
  const folder = board.create({ kind: 'frame', title: 'Notes' })
  writeFileSync(join(root, folder.path, 'indirect.txt'), 'indirect content')
  writeFileSync(join(root, 'direct.txt'), 'explicitly linked')
  writeFileSync(join(root, 'binary.txt'), Buffer.from([8, 0, 3]))
  writeFileSync(join(root, 'large.csv'), 'x'.repeat(530000))
  writeFileSync(join(root, 'other.dat'), 'other data')
  const sources = board.syncFolder().nodes.filter(item => !item.parentId && item.id !== chat.id)
  board.setEdges(sources.map(node => ({ id: node.id, source: node.id, target: chat.id })))
  const context = await collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), [])
  const linked = JSON.parse(context.text.split('\n')[1]).sources
  assert.equal(linked.find(s => s.path === 'direct.txt').text, 'explicitly linked')
  for (const path of ['Notes/indirect.txt', 'binary.txt', 'other.dat', 'large.csv']) {
    assert.equal(linked.find(s => s.path === path).text, undefined)
  }
  assert.equal(linked.find(s => s.path === 'large.csv').truncated, true)
})
