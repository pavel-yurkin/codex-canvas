import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard } from '../server/board.js'
import { parseCanvasImport } from '../server/canvas-items.js'
import { createWorkspaceRegistry } from '../server/workspaces.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'orbis-colors-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return createWorkspaceRegistry(join(root, 'vault'), join(root, 'boards'))
}

test('Card colors survive folder sync, archival, reopening and all JSON Canvas node types', t => {
  const registry = fixture(t)
  const { root, board } = registry.open('default')
  const link = registry.addWorkspaceLink('default', { title: 'Отчёты', color: '#0044FF' })
  const note = board.create(parseCanvasImport({
    kind: 'markdown', name: 'План.md', data: Buffer.from('# План').toString('base64'), color: '4',
  }))
  const sticky = board.create({ kind: 'sticky', text: 'Важно' })
  const chat = board.create({ kind: 'chat' })
  mkdirSync(join(root, 'Inputs'))
  writeFileSync(join(root, 'Inputs', 'data.csv'), 'a,b')
  writeFileSync(join(root, 'Inputs', 'photo.jpg'), 'image')
  const { nodes } = board.syncFolder({ threads: [{ id: 'import', title: 'Чат', folder: 'Inputs' }] })
  const colors = new Map([[link.id, '#0044FF'], [note.id, '4'], [sticky.id, '1'], [chat.id, '#aBc123']])
  for (const [kind, color] of [['frame', '2'], ['file', '3'], ['image', '5'], ['chat', '6']]) {
    const imported = nodes.find(node => node.imported && node.kind === kind)
    colors.set(imported.id, color)
  }
  assert.equal(link.color, colors.get(link.id))
  assert.equal(note.color, colors.get(note.id))
  for (const { id } of nodes) {
    const color = colors.get(id)
    assert.equal(board.update(id, { color }).color, color)
  }
  board.update(sticky.id, { text: 'Срочно' })
  board.archiveChat(chat.id, { markdown: '# Итог' })
  assert.equal(readFileSync(join(root, 'Inputs', 'data.csv'), 'utf8'), 'a,b')
  const reopened = createBoard(root)
  for (const { nodes } of [reopened.syncFolder(), reopened.exportCanvas()]) {
    assert.deepEqual(new Map(nodes.map(({ id, color }) => [id, color])), colors)
  }
  const deferred = nodes.find(node => node.deferredHistory)
  assert.equal(reopened.hydrateThread(deferred.id, []).color, '6')
  for (const { id } of nodes) reopened.update(id, { color: null })
  const cleared = createBoard(root)
  for (const { nodes } of [cleared.get(), cleared.exportCanvas()]) {
    assert.ok(nodes.every(node => !Object.hasOwn(node, 'color')))
  }
})

test('Edge colors persist on save, export with the arrow and label, and clear independently', t => {
  const { root, board } = fixture(t).open('default')
  const { id: source } = board.create({ kind: 'chat', color: '2' })
  const { id: target } = board.create({ kind: 'sticky' })
  const edge = { id: 'one', source, target, sourceHandle: 'right', targetHandle: 'top', label: 'Данные' }
  const other = { id: 'two', source: target, target: source }
  board.setEdges([{ ...edge, color: '#3af120' }])
  board.setEdges([...board.get().edges, { ...other, color: '6' }])
  const reopened = createBoard(root)
  assert.deepEqual(reopened.syncFolder().edges, [{ ...edge, color: '#3af120' }, { ...other, color: '6' }])
  assert.deepEqual(reopened.exportCanvas().edges, [
    { id: 'one', fromNode: source, toNode: target, toEnd: 'arrow', fromSide: 'right', toSide: 'top', label: edge.label, color: '#3af120' },
    { id: 'two', fromNode: target, toNode: source, toEnd: 'arrow', color: '6' },
  ])
  reopened.setEdges([edge, { ...other, color: null }])
  assert.deepEqual(reopened.get().edges, [edge, other])
  assert.ok(reopened.exportCanvas().edges.every(item => !Object.hasOwn(item, 'color')))
  assert.equal(reopened.getNode(source).color, '2')
})

test('Malformed colors are rejected before creating a card or committing a partial update', t => {
  const { root, board } = fixture(t).open('default')
  const { id: source } = board.create({ kind: 'sticky', color: '1' })
  const { id: target } = board.create({ kind: 'chat' })
  const edge = { id: 'edge', source, target, color: '#000000' }
  const before = board.setEdges([edge])
  for (const color of ['0', '7', 1, '', 'red', '#abc', '#12345678', '#fffffg', ' #123456', ['3'], {}]) {
    assert.throws(() => board.create({ kind: 'frame', color }), { status: 400 })
    assert.throws(() => board.update(source, { color, x: 700 }), { status: 400 })
    assert.throws(() => board.setEdges([edge, { id: 'bad', source, target, color }]), { status: 400 })
  }
  assert.deepEqual(createBoard(root).syncFolder(), before)
})

test('Batch color changes are atomic, affect only the selection and leave card contents alone', t => {
  const { root, board } = fixture(t).open('default')
  const frame = board.create({ kind: 'frame', x: 42, y: 58 })
  const note = board.create({ kind: 'sticky', text: 'Текст', parentId: frame.id, color: '3' })
  const other = board.create({ kind: 'chat', color: '4' })
  const ids = [note.id, frame.id]
  const before = board.get()
  for (const invalid of [null, [], frame.id, [null], [''], [42], [frame.id, frame.id]]) {
    assert.throws(() => board.setNodeColors(invalid, '1'), { status: 400 })
  }
  for (const color of [undefined, '9', '#1234', true]) {
    assert.throws(() => board.setNodeColors(ids, color), { status: 400 })
  }
  assert.throws(() => board.setNodeColors([...ids, 'missing'], '1'), { status: 404 })
  assert.deepEqual(board.get(), before)
  assert.deepEqual(createBoard(root).get(), before)

  const color = '#12afD1'
  assert.deepEqual(board.setNodeColors(ids, color), { ids, color })
  assert.deepEqual(createBoard(root).get().nodes, [{ ...frame, color }, { ...note, color }, other])
  assert.deepEqual(board.setNodeColors(ids, null), { ids, color: null })
  const resetNote = { ...note }
  delete resetNote.color
  assert.deepEqual(createBoard(root).get().nodes, [frame, resetNote, other])
  assert.equal(readFileSync(join(root, note.path), 'utf8'), note.text)
})
