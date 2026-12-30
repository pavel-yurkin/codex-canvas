import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoard } from '../server/board.js'
import { parseCanvasImport } from '../server/canvas-items.js'
import { nextMarkdownName } from '../src/board.js'

test('new Markdown names are local to the folder and include hidden and archived files', () => {
  const parent = { path: 'Материалы' }
  const nodes = [
    { path: 'Новая заметка.markdown' },
    { path: 'Материалы/Новая заметка.MD', hidden: true },
    { path: 'chat_archive/Архив.md', artifactPath: 'Материалы/Новая заметка 2.md' },
    { path: 'Материалы/Проект/Новая заметка 3.md' },
  ]
  assert.equal(nextMarkdownName(nodes), 'Новая заметка 2.md')
  assert.equal(nextMarkdownName(nodes, parent), 'Новая заметка 3.md')
  assert.equal(nextMarkdownName(nodes, { path: 'Проект' }), 'Новая заметка.md')
})

test('an empty Markdown import keeps the clicked position, supports editing and never replaces an unindexed file', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orbis-markdown-create-')))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const board = createBoard(root)
  const parent = board.create({ kind: 'frame', title: 'Планы' })
  const name = nextMarkdownName(board.get().nodes, parent)
  const existing = join(root, parent.path, name)
  writeFileSync(existing, 'Оригинал')
  const bounds = { parentId: parent.id, x: 52.75, y: 80, width: 320, height: 248 }
  const item = board.create(parseCanvasImport({ kind: 'markdown', name, data: '', ...bounds }))
  assert.equal(item.path, 'Планы/Новая заметка 2.md')
  for (const [key, value] of Object.entries(bounds)) assert.equal(item[key], value)
  const { markdown, version } = board.getMarkdown(item.id)
  assert.equal(markdown, '')
  board.saveMarkdown(item.id, { markdown: '# Черновик', version })
  assert.equal(readFileSync(existing, 'utf8'), 'Оригинал')
  assert.equal(readFileSync(join(root, item.path), 'utf8'), '# Черновик')
})
