import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoard, stateFileName } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { createWorkspaceRegistry } from '../server/workspaces.js'

function workspaceRegistry(t) {
  const root = mkdtempSync(join(tmpdir(), 'canvas-workspace-links-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return createWorkspaceRegistry(join(root, 'vault'), join(root, 'boards'))
}

test('workspace links persist without files, stay at the root and export as absolute URLs', t => {
  const registry = workspaceRegistry(t)
  const { board, root } = registry.open('default')
  const target = registry.create('Аналитика')
  const input = { kind: 'workspace', title: target.title, targetWorkspaceId: target.id }
  const link = board.create({ ...input, x: 40, y: 30 })
  assert.equal(link.parentId, null)
  assert.equal(link.path, undefined)
  assert.equal(link.targetWorkspaceId, target.id)
  const geometry = { x: -40, y: 90, width: 280, height: 130 }
  const moved = board.update(link.id, { ...geometry, title: 'Отчёты' })
  assert.deepEqual(moved, { ...link, ...geometry, title: 'Отчёты' })
  assert.deepEqual(readdirSync(root), [stateFileName])
  assert.deepEqual(createBoard(root).syncFolder().nodes, [moved])

  const base = 'http://127.0.0.1:12345'
  assert.deepEqual(board.exportCanvas(base).nodes, [
    { id: link.id, ...geometry, type: 'link', url: base + '/?workspace=' + target.id },
  ])
  const other = registry.open(target.id).board
  other.create({ kind: 'workspace', targetWorkspaceId: 'default' })
  assert.equal(other.exportCanvas(base).nodes[0].url, base + '/?workspace=default')

  const frame = board.create({ kind: 'frame' })
  assert.throws(() => board.create({ ...input, parentId: frame.id }), { status: 400 })
  assert.throws(() => board.update(link.id, { parentId: frame.id }), { status: 400 })
  for (const targetWorkspaceId of [undefined, [target.id], '../folder', 'https://example.com']) {
    assert.throws(() => board.create({ ...input, targetWorkspaceId }), { status: 400 })
  }
  assert.deepEqual(board.syncFolder().nodes, [moved, frame])
})

test('links pass no chat context and removing one preserves both boards and unrelated edges', async t => {
  const registry = workspaceRegistry(t)
  const { board, root } = registry.open('default')
  const target = registry.create('Аналитика')
  const other = registry.open(target.id).board
  const note = other.create({ kind: 'markdown', text: 'Только на другой доске' })
  const link = board.create({ kind: 'workspace', targetWorkspaceId: target.id, title: target.title })
  const chat = board.create({ kind: 'chat' })
  const sticky = board.create({ kind: 'sticky', text: 'Локальные данные' })
  const local = { id: 'local', source: sticky.id, target: chat.id }
  board.setEdges([
    { id: 'out', source: link.id, target: chat.id },
    { id: 'in', source: sticky.id, target: link.id },
    local,
  ])
  const context = await collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), [])
  assert.deepEqual(JSON.parse(context.text.split('\n')[1]).sources, [
    { kind: 'sticky', title: sticky.title, text: sticky.text },
  ])
  assert.deepEqual(context.images, [])
  for (const node of [chat, sticky]) {
    assert.throws(() => board.removeWorkspaceLink(node.id), { status: 400 })
  }
  const result = board.removeWorkspaceLink(link.id)
  assert.deepEqual(result.nodes, [chat, sticky])
  assert.deepEqual(result.edges, [local])
  assert.deepEqual(createBoard(root).syncFolder(), result)
  assert.throws(() => board.removeWorkspaceLink(link.id), { status: 404 })
  assert.equal(other.getMarkdown(note.id).markdown, 'Только на другой доске')
})
