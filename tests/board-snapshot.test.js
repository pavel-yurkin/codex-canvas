import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { collectMarkdownLinks } from '../server/markdown-links.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbis-snapshot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return createBoard(root)
}

test('A metadata snapshot omits transcripts and isolates nested data from the board', t => {
  const board = fixture(t)
  const chat = board.create({ kind: 'chat', exampleDialogue: { question: 'Q', answer: 'A', detail: 'Details' } })
  board.appendMessage(chat.id, { role: 'user', text: 'Private message' })
  const note = board.create({ kind: 'markdown', text: 'Note' })
  board.setEdges([{ id: 'arrow', source: note.id, target: chat.id }])
  const before = board.get()
  const metadata = board.get({ includeMessages: false })
  assert.equal(Object.hasOwn(metadata.nodes[0], 'messages'), false)
  assert.equal(JSON.stringify(metadata).includes('Private message'), false)
  metadata.nodes[0].exampleDialogue.answer = 'Edited'
  metadata.nodes[1].title = 'Title'
  metadata.edges[0].id = 'Changed'
  assert.deepEqual(board.get(), before)
  assert.equal(before.nodes[0].messages[0].text, 'Private message')
})

test('Markdown indexing preserves archive links and excludes raw chat transcripts without copying messages', async t => {
  const board = fixture(t)
  const chat = board.create({ kind: 'chat', title: 'Archived' })
  board.appendMessage(chat.id, { role: 'user', text: 'Private history' })
  board.archiveChat(chat.id, { markdown: '[[Report]]' })
  const active = board.create({ kind: 'chat', title: 'Active' })
  board.appendMessage(active.id, { role: 'user', text: '[[Report]]' })
  const note = board.create({ kind: 'markdown', title: 'Report', text: '# Report' })
  const result = await collectMarkdownLinks({ get(options) {
    assert.equal(options.includeMessages, false)
    return board.get(options)
  } }, [])
  assert.deepEqual(result.documents.map(node => node.id).sort(), [chat.id, note.id].sort())
  assert.deepEqual(result.edges.map(({ source, target }) => [source, target]), [[chat.id, note.id]])
})

test('Linked chats use one revision even when a deferred source yields to concurrent edits', async t => {
  const board = fixture(t)
  const target = board.create({ kind: 'chat', title: 'Target' })
  const previous = board.create({ kind: 'chat', title: 'Previous' })
  const unrelated = board.create({ kind: 'chat', title: 'Unrelated' })
  board.appendMessage(previous.id, { role: 'user', text: 'Original' })
  board.appendMessage(unrelated.id, { role: 'user', text: 'Private' })
  const { nodes } = board.syncFolder({ threads: [{ id: 'thread', folder: '', title: 'Deferred' }] })
  const deferred = nodes.find(node => node.threadId === 'thread')
  board.setEdges([deferred, previous].map(node => ({ id: node.id, source: node.id, target: target.id })))
  const reads = []
  const reader = {
    ...board,
    getNode(id) { reads.push(id); return board.getNode(id) },
  }
  const context = await collectLinkedContext(reader, target.id, board.getChatFolder(target.id), [], async node => {
    await Promise.resolve()
    node.title = 'Local change'
    board.appendMessage(previous.id, { role: 'assistant', text: 'New answer' })
    board.setEdges([])
    return [{ role: 'user', text: 'Remote' }]
  })
  assert.deepEqual(JSON.parse(context.text.split('\n')[1]).sources.map(source => source.text), ['User: Remote', 'User: Original'])
  assert.ok(reads.includes(previous.id))
  assert.ok(!reads.includes(unrelated.id) && !reads.includes(target.id))
  assert.equal(board.getNode(deferred.id).title, 'Deferred')
  assert.equal(board.getNode(previous.id).messages.at(-1).text, 'New answer')
  assert.equal((await collectLinkedContext(board, target.id, board.getChatFolder(target.id), [])).text, '')
})
