import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard, stateFileName } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbiwise-web-link-board-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, board: createBoard(root) }
}

test('Web links keep their layout inside folders, reopen without files and export as JSON Canvas links', t => {
  const { root, board } = fixture(t)
  const folder = board.create({ kind: 'frame', title: 'Источники', x: 70, y: 120 })
  const url = 'https://example.com/reading?chapter=1#top'
  const link = board.create({ kind: 'link', url: '  HTTPS://EXAMPLE.COM:443/reading?chapter=1#top  ' })
  assert.equal(link.url, url)
  assert.equal(link.title, 'example.com')
  assert.equal(link.path, undefined)
  assert.deepEqual([link.width, link.height], [320, 178])
  const moved = board.update(link.id, { parentId: folder.id, x: 30, y: 62, color: '4', title: 'Читать' })
  assert.deepEqual(readdirSync(root).sort(), [stateFileName, folder.path])
  assert.deepEqual(readdirSync(join(root, folder.path)), [])

  const reopened = createBoard(root)
  assert.deepEqual(reopened.syncFolder().nodes, [folder, moved])
  assert.deepEqual(reopened.exportCanvas().nodes[1], {
    id: link.id, type: 'link', url, x: 100, y: 182, width: 320, height: 178, color: '4',
  })
  const renamed = reopened.update(folder.id, { title: 'Материалы' })
  assert.equal(reopened.syncFolder().nodes.find(node => node.id === link.id).parentId, renamed.id)
  reopened.forgetFolder(reopened.getFolderPath(folder.id))
  assert.equal(createBoard(root).get().nodes.length, 0)
})

test('Web links validate addresses, supply only URL context and remove only the confirmed card', async t => {
  const { root, board } = fixture(t)
  for (const url of [null, 'example.com', 'https://', 'javascript:alert(1)', 'file:///local', 'https://a:b@example.com',
    'https://example.com\nhttps://second.example', 'https://example.com/' + 'a'.repeat(2048)]) {
    assert.throws(() => board.create({ kind: 'link', url }), { status: 400 })
  }
  const chat = board.create({ kind: 'chat' })
  const note = board.create({ kind: 'sticky', text: 'Сохрани меня' })
  const original = 'https://example.com/'
  const link = board.create({ kind: 'link', title: 'Справка', url: original })
  assert.throws(() => board.create({ kind: 'link', url: original, parentId: note.id }), { status: 400 })
  assert.throws(() => board.update(note.id, { url: original }), { status: 400 })
  assert.throws(() => board.update(link.id, { url: 'file:///local' }), { status: 400 })
  assert.throws(() => board.getTrashFilePath(link.id, note.path), { status: 400 })

  const local = { id: 'stick-to-chat', source: note.id, target: chat.id }
  board.setEdges([{ id: 'web-to-chat', source: link.id, target: chat.id }, local])
  const url = 'https://example.org/help'
  const updated = board.update(link.id, { url })
  assert.equal(updated.title, 'Справка')
  assert.throws(() => board.removeLink(link.id, original), { status: 409 })
  assert.throws(() => board.removeLink(note.id, url), { status: 400 })
  const context = await collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), [])
  assert.deepEqual(JSON.parse(context.text.split('\n')[1]).sources, [
    { kind: 'link', title: 'Справка', url },
    { kind: 'sticky', title: note.title, text: note.text },
  ])
  assert.deepEqual(context.images, [])
  const result = board.removeLink(link.id, url)
  assert.deepEqual(result.nodes, [chat, note])
  assert.deepEqual(result.edges, [local])
  assert.deepEqual(createBoard(root).syncFolder(), result)
  assert.equal(readFileSync(join(root, note.path), 'utf8'), note.text)
})
