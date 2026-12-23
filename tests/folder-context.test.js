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
