import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard, stateFileName } from '../server/board.js'
import { parsePresentationImport } from '../server/canvas-items.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { isPresentation, maxPresentationBytes, presentationSize } from '../src/presentations.js'
import { tryFileSymlink } from './fs-fixtures.js'

// Only the container markers belong to the import layer. Rendering is tested
// separately with complete documents.
const examples = {
  pptx: Buffer.from('PK\x03\x04[Content_Types].xml\0ppt/presentation.xml\0PK\x05\x06'),
  ppt: Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.from('PowerPoint Document\0', 'utf16le')]),
  odp: Buffer.from('PK\x03\x04mimetypeapplication/vnd.oasis.opendocument.presentation\0content.xml\0PK\x05\x06'),
  pdf: Buffer.from('%PDF-1.6\n%\u00ff\u00ff\u00ff\u00ff\n%%EOF\n'),
}

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orbiwise-import-')))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  return root
}

test('Presentation uploads preserve binary data, position and extension without replacing existing files', t => {
  const root = fixture(t)
  const board = createBoard(root)
  const folder = board.create({ kind: 'frame', title: 'Доклады' })
  for (const [type, bytes] of Object.entries(examples)) {
    const original = join(root, folder.path, 'Слайды.' + type)
    writeFileSync(original, 'original')
    const bounds = { parentId: folder.id, x: 41.5, y: 80.25, width: 420, height: 310 }
    const input = parsePresentationImport({ name: 'Слайды.' + type.toUpperCase(), ...bounds }, bytes)
    const node = board.create(input)
    assert.equal(node.kind, 'file')
    assert.ok(isPresentation(node))
    assert.equal(node.title, 'Слайды')
    assert.equal(node.path, 'Доклады/Слайды 2.' + type)
    for (const [field, value] of Object.entries(bounds)) assert.equal(node[field], value)
    assert.equal(readFileSync(original, 'utf8'), 'original')
    assert.deepEqual(readFileSync(board.getReferencePath(node.id).absolute), bytes)
    assert.equal(board.getTrashFilePath(node.id, node.path), realpathSync(join(root, node.path)))
    assert.equal('bytes' in node, false)
  }
  const synced = board.syncFolder()
  assert.equal(synced.nodes.filter(isPresentation).length, 8)
  assert.deepEqual(synced, createBoard(root).syncFolder())
})

test('Imported decks support renames, moves, Markdown links, chat context and canvas export', async t => {
  const root = fixture(t)
  const board = createBoard(root)
  const folder = board.create({ kind: 'frame', title: 'Talks' })
  const note = board.create({ kind: 'markdown', text: '' })
  const chat = board.create({ kind: 'chat' })
  const deck = board.create(parsePresentationImport({ name: 'Demo.pptx' }, examples.pptx))
  assert.equal(deck.width, presentationSize.width)
  assert.equal(deck.height, presentationSize.height)
  board.setEdges([{ id: 'a', source: note.id, target: deck.id }, { id: 'b', source: deck.id, target: chat.id }])
  assert.equal(board.getMarkdown(note.id).markdown, '[Demo](Demo.pptx)')
  const moved = board.update(deck.id, { parentId: folder.id, title: 'First Demo.PPTX' })
  assert.equal(moved.path, 'Talks/First Demo.pptx')
  assert.equal(existsSync(join(root, deck.path)), false)
  assert.deepEqual(readFileSync(join(root, moved.path)), examples.pptx)
  assert.equal(board.getMarkdown(note.id).markdown, '[First Demo](Talks/First%20Demo.pptx)')
  const context = await collectLinkedContext(board, chat.id, root, [])
  assert.ok(context.text.includes('Talks/First Demo.pptx'))
  assert.ok(!context.text.includes('presentation.xml'))
  assert.equal(board.exportCanvas().nodes.find(item => item.id === deck.id).file, moved.path)
  const synced = board.syncFolder()
  assert.equal(synced.nodes.filter(isPresentation).length, 1)
  assert.deepEqual(board.getNode(deck.id), { ...deck, title: 'First Demo', path: moved.path, parentId: folder.id })
})

test('Discovery gives new presentations preview space while preserving existing sizes, coordinates and visibility', t => {
  const root = fixture(t)
  const old = { id: 'saved', kind: 'file', title: 'Old.pptx', path: 'Old.pptx', imported: true,
    x: -40, y: -82, width: 260, height: 110, parentId: null }
  const board = createBoard(root, { initialState: JSON.stringify({ nodes: [old], edges: [] }) })
  writeFileSync(join(root, old.path), examples.pptx)
  mkdirSync(join(root, 'Folder'))
  writeFileSync(join(root, 'Folder', 'new.PDF'), examples.pdf)
  writeFileSync(join(root, 'Generic.csv'), 'a,b')
  tryFileSymlink(t, join(root, old.path), join(root, 'symlink.pptx'))
  const { nodes } = board.syncFolder()
  assert.deepEqual(board.getNode(old.id), old)
  assert.equal(nodes.length, 4)
  const slide = nodes.find(node => node.path === 'Folder/new.PDF')
  const folder = nodes.find(node => node.id === slide.parentId)
  assert.ok(slide.imported && isPresentation(slide))
  assert.ok(folder.width > slide.x + slide.width && folder.height > slide.y + slide.height)
  assert.equal(slide.width, presentationSize.width)
  assert.equal(slide.height, presentationSize.height)
  assert.equal(nodes.find(node => node.path === 'Generic.csv').width, 260)
  assert.throws(() => board.update(slide.id, { title: 'Новое' }), /Finder/)
  board.setNodeVisibility([slide.id], true)
  assert.equal(createBoard(root).syncFolder().nodes.find(node => node.id === slide.id).hidden, true)
  assert.equal(board.exportCanvas().nodes.find(node => node.id === slide.id), undefined)
})

test('Invalid names, extensions, mismatched containers and excessive sizes leave the folder untouched', t => {
  const root = fixture(t)
  const board = createBoard(root)
  for (const name of ['', undefined, '../outside.pdf', 'a/b.pdf', 'a\\b.pdf', '.hidden.pdf', ' .pdf', 'a\0b.pdf', 'a.txt', 'a.pptm']) {
    assert.throws(() => parsePresentationImport({ name }, examples.pdf), error => [400, 415].includes(error.status))
  }
  for (const [type, bytes] of Object.entries(examples)) {
    assert.throws(() => parsePresentationImport({ name: 'a.' + type }, bytes.subarray(0, 8)), { status: 415 })
    assert.throws(() => parsePresentationImport({ name: 'a.' + type }, type === 'odp' ? examples.pptx : examples.odp), { status: 415 })
  }
  assert.throws(() => parsePresentationImport({ name: 'a.pdf' }, Buffer.alloc(0)), { status: 400 })
  assert.throws(() => parsePresentationImport({ name: 'a.pdf' }, Buffer.alloc(maxPresentationBytes + 1)), { status: 413 })
  assert.throws(() => board.create({ kind: 'file', extension: '.js', bytes: examples.pptx }), { status: 415 })
  assert.throws(() => board.create(parsePresentationImport({ name: 'a.pdf', width: NaN }, examples.pdf)), { status: 400 })
  assert.throws(() => board.create(parsePresentationImport({ name: 'a.pdf', parentId: 'absent' }, examples.pdf)), { status: 404 })
  assert.deepEqual(board.get().nodes, [])
  assert.deepEqual(readdirSync(root), [stateFileName])
})
