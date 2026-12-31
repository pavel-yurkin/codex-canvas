import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createBoard } from '../server/board.js'
import { collectLinkedContext, linkedContextState } from '../server/chat-context.js'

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

test('linked image revisions ignore manual attachment offsets and detect replaced images', async t => {
  const root = mkdtempSync(join(tmpdir(), 'orbiwise-image-context-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const imagePath = join(root, 'Picture.png')
  const original = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const replacement = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4yMAARAAIgAHj6JENKwAAAABJRU5ErkJggg==', 'base64')
  writeFileSync(imagePath, original)
  const board = createBoard(root)
  const chat = board.create({ kind: 'chat', title: 'Review' })
  const image = board.syncFolder().nodes.find(node => node.kind === 'image')
  board.setEdges([{ id: 'picture', source: image.id, target: chat.id }])
  const collect = (uploads = [], previous) => collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), uploads, undefined, previous)
  const first = await collect()
  const withUpload = await collect([{ bytes: replacement }])
  const attachmentIndex = ({ text }) => JSON.parse(text.split('\n')[1]).sources[0].imageAttachment
  assert.equal(attachmentIndex(first), 1)
  assert.equal(attachmentIndex(withUpload), 2)
  assert.deepEqual(withUpload.images, first.images)
  assert.match(first.revision, /^[a-f0-9]{64}$/u)
  assert.equal(withUpload.revision, first.revision)

  writeFileSync(imagePath, replacement)
  const replaced = await collect()
  assert.deepEqual(replaced.images, first.images)
  assert.equal(attachmentIndex(replaced), 1)
  assert.notEqual(replaced.revision, first.revision)

  const restore = context => linkedContextState(JSON.parse(context.text.split('\n')[1]))
  const full = Array.from({ length: 5 }, () => ({ bytes: original }))
  const unchanged = await collect(full, restore(replaced))
  assert.equal(unchanged.text, '')
  assert.deepEqual(unchanged.images, [])

  // Only the second picture needs a slot, directly after the manual upload.
  const nextPath = join(root, 'Next.png')
  writeFileSync(nextPath, original)
  const next = board.syncFolder().nodes.find(node => node.path === 'Next.png')
  board.setEdges([image, next].map(({ id }) => ({ id, source: id, target: chat.id })))
  const added = await collect([{ bytes: original }], restore(replaced))
  const [reference, addedImage] = JSON.parse(added.text.split('\n')[1]).sources
  assert.equal(reference.unchangedFrom, 1)
  assert.equal(reference.imageAttachment, undefined)
  assert.equal(addedImage.imageAttachment, 2)
  assert.deepEqual(added.images, [nextPath])
  const followup = await collect([], restore(added))
  assert.equal(followup.text, '')
  assert.deepEqual(followup.images, [])

  writeFileSync(imagePath, original)
  const changed = await collect([], restore(added))
  assert.deepEqual(changed.images, [imagePath])
  assert.equal(attachmentIndex(changed), 1)
  assert.equal(JSON.parse(changed.text.split('\n')[1]).sources[1].unchangedFrom, 2)
})

test('renaming a chat does not change the revision of its generated Markdown backlink', async t => {
  const root = mkdtempSync(join(tmpdir(), 'orbiwise-backlink-context-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const board = createBoard(root)
  const chat = board.create({ kind: 'chat', title: 'Review' })
  const note = board.create({ kind: 'markdown', title: 'Notes', text: 'Reference' })
  board.setEdges([{ id: 'notes', source: note.id, target: chat.id }])
  const collect = () => collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), [])
  const first = await collect()
  board.update(chat.id, { title: 'Renamed [review]' })
  const renamed = await collect()
  const sourceText = ({ text }) => JSON.parse(text.split('\n')[1]).sources[0].text
  const url = `(?workspace=default&node=${chat.id})`
  assert.equal(sourceText(first), `Reference\n\n[Чат · Review]${url}`)
  assert.equal(sourceText(renamed), `Reference\n\n[Чат · Renamed \\[review\\]]${url}`)
  assert.equal(renamed.revision, first.revision)

  const { markdown, version } = board.getMarkdown(note.id)
  board.saveMarkdown(note.id, { markdown: `Updated ${markdown}`, version })
  assert.notEqual((await collect()).revision, first.revision)
})
