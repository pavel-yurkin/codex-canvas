import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { collectLinkedContext } from '../server/chat-context.js'
import { collectMarkdownLinks } from '../server/markdown-links.js'
import { createWorkspaceRegistry } from '../server/workspaces.js'
import { showsChatComposer } from '../src/board.js'

function assertChatLayout({ nodes }) {
  for (const chat of nodes.filter(node => node.kind === 'chat')) {
    assert.ok(showsChatComposer(chat), 'Show the composer on ' + chat.title)
    for (const other of nodes) {
      if (other.id === chat.id) continue
      assert.ok(other.x >= chat.x + chat.width || other.x + other.width <= chat.x
        || other.y >= chat.y + chat.height || other.y + other.height <= chat.y,
      chat.title + ' overlaps ' + other.title)
    }
  }
}

test('analytics workspace keeps its layout and passes fresh data and answers to the right chats', async t => {
  const root = mkdtempSync(join(tmpdir(), 'canvas-analytics-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const vault = join(root, 'vault')
  const storage = join(root, 'boards')
  const registry = createWorkspaceRegistry(vault, storage)
  assert.throws(() => registry.create('Неизвестный', 'missing'), { status: 400 })
  const plain = registry.create('Пустая')
  assert.deepEqual(registry.open(plain.id).board.syncFolder().nodes, [])
  const { id } = registry.create('Аналитика', 'analytics')
  const initial = registry.open(id).board.get()
  const detail = initial.nodes.find(node => node.kind === 'workspace')
  const child = registry.open(detail.targetWorkspaceId)
  assertChatLayout(initial)
  assertChatLayout(child.board.get())
  assert.equal(child.parentWorkspaceId, id)
  assert.equal(child.board.syncFolder().nodes.filter(node => node.kind === 'chat').length, 1)
  assert.equal(child.board.get().edges.length, 2)
  const { board } = createWorkspaceRegistry(vault, storage).open(id)
  assert.deepEqual(board.syncFolder(), initial)

  const chats = initial.nodes.filter(node => node.kind === 'chat').sort((a, b) => a.title.localeCompare(b.title))
  assert.deepEqual(chats.map(chat => chat.title.slice(0, 2)), ['01', '02', '03'])
  async function sources(chat) {
    const folder = board.getChatFolder(chat.id)
    const { text, images } = await collectLinkedContext(board, chat.id, folder, [])
    const sources = JSON.parse(text.split('\n')[1]).sources
    const pictures = sources.filter(source => source.kind === 'image')
    assert.equal(pictures.length, 1)
    assert.equal(pictures[0].imageAttachment, 1)
    assert.deepEqual(images, [resolve(folder, pictures[0].path)])
    return sources
  }
  const imagePaths = new Set()
  for (const chat of chats) {
    assert.deepEqual(chat.messages, [])
    assert.match(chat.promptTemplate, /\S/u)
    for (const field of ['question', 'answer', 'detail']) assert.match(chat.exampleDialogue[field], /\S/u)
    assert.equal(readFileSync(join(initial.root, chat.path), 'utf8'), '# Переписка\n')
    const context = await sources(chat)
    imagePaths.add(context.find(source => source.kind === 'image').path)
    assert.ok(context.filter(source => source.kind === 'chat').every(source => source.text === ''))
  }
  assert.equal(imagePaths.size, 3)

  const [first, second, summary] = chats
  const inputs = []
  for (const chat of [first, second]) {
    const notes = (await sources(chat)).filter(source => source.kind === 'markdown')
    assert.equal(notes.length, 1)
    const file = resolve(board.getChatFolder(chat.id), notes[0].path)
    const note = initial.nodes.find(node => node.kind === 'markdown' && join(initial.root, node.path) === file)
    assert.match(notes[0].text, /\S/u)
    assert.equal(notes[0].text, board.getMarkdown(note.id).markdown.trim())
    inputs.push(note.id)
  }
  assert.notEqual(inputs[0], inputs[1])
  const { edges } = await collectMarkdownLinks(board)
  for (const note of initial.nodes.filter(node => node.kind === 'markdown' && !inputs.includes(node.id))) {
    assert.deepEqual(edges.filter(edge => edge.source === note.id).map(edge => edge.target).sort(), [...inputs].sort())
  }
  const { version } = board.getMarkdown(inputs[0])
  board.saveMarkdown(inputs[0], { version, markdown: 'Изменённые данные' })
  assert.equal((await sources(first)).find(source => source.kind === 'markdown').text, 'Изменённые данные')

  board.appendMessage(first.id, { role: 'assistant', text: 'Ответ A' })
  board.appendMessage(second.id, { role: 'assistant', text: 'Ответ B' })
  const results = (await sources(summary)).filter(source => source.kind !== 'image')
  assert.deepEqual(results.map(source => source.kind), ['chat', 'chat'])
  assert.deepEqual(results.map(source => source.text).sort(), ['Codex: Ответ A', 'Codex: Ответ B'])
})
