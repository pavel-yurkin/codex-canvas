import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard, stateFileName } from '../server/board.js'
import { maxMarkdownBytes } from '../server/canvas-items.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { collectMarkdownLinks } from '../server/markdown-links.js'
import { createWorkspaceRegistry } from '../server/workspaces.js'
import { tryFileSymlink } from './fs-fixtures.js'

function fixture(t) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orbiwise-links-')))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'Project')
  const board = createBoard(root)
  const note = (title, text = '', parentId) => board.create({ kind: 'markdown', text, title, parentId })
  const read = node => readFileSync(join(root, node.path), 'utf8')
  return { root, board, note, read, temp }
}

const arrow = (source, target, id = 'a') => ({ id, source: source.id, target: target.id })

test('Connector writes a relative Markdown link, indexes a backlink, and round-trips the original bytes', async t => {
  const { root, board, note, read } = fixture(t)
  const folder = board.create({ kind: 'frame', title: 'Папка' })
  const original = '\ufeff# Текст\r\n\r\nОдин\r\n'
  const source = note('Основная', original, folder.id)
  const target = note('План [2] (Q#1)%', '# План')
  chmodSync(join(root, source.path), 0o600)
  const permissions = statSync(join(root, source.path)).mode & 0o777
  const before = board.getMarkdown(source.id)
  const edge = arrow(source, target)
  assert.deepEqual(board.setEdges([edge]).changedMarkdown, [source.id])
  assert.equal(read(source), original + '\r\n[План \\[2\\] (Q#1)%](../%D0%9F%D0%BB%D0%B0%D0%BD%20%5B2%5D%20%28Q%231%29%25.md)\r\n')
  assert.equal(read(target), '# План')
  assert.equal(statSync(join(root, source.path)).mode & 0o777, permissions)
  const links = await collectMarkdownLinks(board, [])
  assert.deepEqual(links.edges.map(({ source, target }) => [source, target]), [[source.id, target.id]])
  assert.throws(() => board.saveMarkdown(source.id, before), { status: 409 })
  const linked = read(source)
  assert.equal(board.setEdges([{ ...edge, color: '2' }, { ...edge, id: 'b' }]).changedMarkdown, undefined)
  board.setEdges([{ ...edge, id: 'b' }])
  assert.equal(read(source), linked)
  const reopened = createBoard(root)
  assert.deepEqual(reopened.setEdges([]).changedMarkdown, [source.id])
  assert.equal(read(source), original)
})

test('Existing wikilinks and hand-written links survive reconnecting and unlinking', t => {
  const { board, note, read } = fixture(t)
  const text = '[[Target|alias]]\n\n[Other](./Other.md#fragment)\n\n`[[In code]]`'
  const source = note('Source', text)
  const target = note('Target')
  const other = note('Other')
  const inCode = note('In code')
  board.setEdges([arrow(source, target), arrow(source, other, 'b')])
  assert.equal(read(source), text)
  board.setEdges([arrow(source, inCode)])
  assert.equal(read(source), text + '\n\n[In code](In%20code.md)')
  board.setEdges([arrow(other, source)])
  assert.equal(read(source), text)
  assert.equal(read(other), '[Source](Source.md)')
  board.setEdges([])
  assert.equal(read(other), '')
})

test('Unlink restores original line breaks, including for several links and an example in code', t => {
  const { board, note, read } = fixture(t)
  const first = note('A')
  const second = note('B')
  for (const original of ['', 'Text', 'Text\n', 'Text\n\n', 'Text\r\n', '~~~\n[A](A.md)\n~~~\n']) {
    const source = note('Source', original)
    const links = [arrow(source, first), arrow(source, second, 'b')]
    board.setEdges(links)
    board.setEdges([links[1]])
    assert.ok(read(source).includes('[B](B.md)'))
    board.setEdges([])
    assert.equal(read(source), original)
  }
})

test('Equivalent file paths and reordered chat parameters count as existing links', t => {
  const { root, board, note, read } = fixture(t)
  const chat = board.create({ kind: 'chat' })
  writeFileSync(join(root, 'Picture.png'), 'binary')
  const image = board.syncFolder().nodes.find(node => node.kind === 'image')
  const text = `[Photo](./Picture.png)\n[Discussion](?node=${chat.id}&workspace=default)`
  const source = note('Source', text)
  board.setEdges([arrow(source, chat), arrow(source, image, 'b')])
  assert.equal(read(source), text)
  board.setEdges([])
  assert.equal(read(source), text)
})

test('Deleting an arrow only removes an unmodified standalone link outside code', t => {
  const { board, note, read, root } = fixture(t)
  const source = note('Source', 'Text')
  const target = note('Target')
  for (const edited of ['[My label](Target.md)', '~~~\n[Target](Target.md)\n~~~', 'See [Target](Target.md) for details']) {
    writeFileSync(join(root, source.path), 'Text')
    board.setEdges([arrow(source, target)])
    assert.equal(read(source), 'Text\n\n[Target](Target.md)')
    writeFileSync(join(root, source.path), edited)
    board.setEdges([])
    assert.equal(read(source), edited)
  }
})

test('Source and target moves, frame renames, and hiding maintain the correct file paths', t => {
  const { board, note, read } = fixture(t)
  const first = board.create({ kind: 'frame', title: 'One' })
  const second = board.create({ kind: 'frame', title: 'Two' })
  let source = note('Source', 'Text')
  const target = note('Target', 'Details', second.id)
  board.setEdges([arrow(source, target)])
  assert.equal(read(source), 'Text\n\n[Target](Two/Target.md)')
  source = board.update(source.id, { parentId: first.id })
  assert.deepEqual(source.changedMarkdown, [source.id])
  assert.equal(board.getNode(source.id).changedMarkdown, undefined)
  assert.equal(read(source), 'Text\n\n[Target](../Two/Target.md)')
  board.update(second.id, { title: 'Renamed' })
  assert.equal(read(source), 'Text\n\n[Target](../Renamed/Target.md)')
  board.update(target.id, { parentId: first.id, title: 'New' })
  assert.equal(read(source), 'Text\n\n[New](New.md)')
  assert.deepEqual(board.setNodeVisibility([target.id], true).edges, [])
  assert.equal(read(source), 'Text\n\n[New](New.md)')
  board.setNodeVisibility([target.id], false)
  board.setEdges([arrow(source, target)])
  assert.equal(read(source), 'Text\n\n[New](New.md)')
  board.setEdges([])
  assert.equal(read(source), 'Text')
})

test('Chat deep links use the selected folder and preserve context through forks without writing transcripts', async t => {
  const { root, temp, read } = fixture(t)
  const registry = () => createWorkspaceRegistry(join(temp, 'Legacy'), join(temp, 'Storage'))
  const folders = registry()
  const { id } = folders.attach(root)
  const { board } = folders.open(id)
  const source = board.create({ kind: 'markdown', title: 'Source', text: 'Reference' })
  const chat = board.create({ kind: 'chat', title: 'Chat' })
  board.setEdges([arrow(source, chat), arrow(chat, source, 'b')])
  const link = `[Чат · Chat](?workspace=${id}&node=${chat.id})`
  assert.equal(read(source), 'Reference\n\n' + link)
  assert.equal(chat.path, undefined)
  const context = await collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), [])
  assert.deepEqual(JSON.parse(context.text.split('\n')[1]).sources.map(item => item.text), [read(source)])
  const reopened = registry().open(id).board
  const { node, changedMarkdown } = reopened.forkChat(chat.id, { title: 'Fork' })
  assert.deepEqual(changedMarkdown, [source.id])
  assert.equal(read(source), 'Reference\n\n' + link + `\n\n[Чат · Fork](?workspace=${id}&node=${node.id})`)
  reopened.setEdges([arrow(source, chat)])
  reopened.update(chat.id, { title: 'Changed' })
  assert.equal(read(source), 'Reference\n\n' + link.replace('· Chat', '· Changed'))
  reopened.setEdges([])
  assert.equal(read(source), 'Reference')
  assert.deepEqual(readdirSync(root).filter(name => name.endsWith('.md')), ['Source.md'])
})

test('Local files and images get normal relative links without embedding their contents', t => {
  const { root, board, note, read } = fixture(t)
  const source = note('Source', '# Notes')
  writeFileSync(join(root, 'Test data.csv'), 'a,b,c')
  writeFileSync(join(root, 'Picture.png'), 'binary')
  const { nodes } = board.syncFolder()
  const image = nodes.find(node => node.kind === 'image')
  const file = nodes.find(node => node.kind === 'file')
  board.setEdges([arrow(source, image), arrow(file, source, 'b')])
  assert.equal(read(source), '# Notes\n\n[Picture](Picture.png)\n\n[Test data.csv](Test%20data.csv)')
  assert.equal(read(file), 'a,b,c')
  assert.equal(read(image), 'binary')
  board.setEdges([])
  assert.equal(read(source), '# Notes')
})

test('Unclosed code, unsafe paths and oversized notes cannot cause partial changes', t => {
  const { board, root, note, read, temp } = fixture(t)
  const source = note('Source', 'Text')
  const second = note('Second', '~~~\nExample')
  const target = note('Target')
  const edges = [arrow(source, target), arrow(second, target, 'b')]
  assert.throws(() => board.setEdges(edges), { status: 409 })
  const path = join(root, second.path)
  writeFileSync(path, 'x'.repeat(maxMarkdownBytes))
  assert.throws(() => board.setEdges(edges), { status: 413 })
  const outside = join(temp, 'Secret.md')
  renameSync(path, outside)
  if (tryFileSymlink(t, outside, path)) {
    assert.throws(() => board.setEdges(edges), { status: 409 })
  }
  assert.deepEqual(board.get().edges, [])
  assert.equal(read(source), 'Text')
  assert.equal(readFileSync(outside, 'utf8'), 'x'.repeat(maxMarkdownBytes))
})

test('A failed layout save rolls back both Markdown edits and file renames', t => {
  const { root, board, note, read } = fixture(t)
  const source = note('Source', 'Text')
  const target = note('Target')
  const other = note('Other', 'More')
  board.setEdges([arrow(source, target)])
  const before = board.get()
  const linked = read(source)
  renameSync(join(root, stateFileName), join(root, 'backup.json'))
  mkdirSync(join(root, stateFileName))
  assert.throws(() => board.setEdges([arrow(other, target)]))
  assert.throws(() => board.update(target.id, { title: 'Moved' }))
  assert.deepEqual(board.get(), before)
  assert.equal(read(source), linked)
  assert.equal(read(target), '')
  assert.equal(read(other), 'More')
})
