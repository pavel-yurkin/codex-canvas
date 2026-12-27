import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chatForkPosition, folderEntries, placeFolderEntries } from '../server/folder-layout.js'

test('Chat forks avoid occupied neighbors without crossing a frame header', () => {
  const source = { id: 'original', x: 28, y: 62, width: 300, height: 140, parentId: 'p' }
  const right = { ...source, id: 'right', x: 356 }
  const below = { ...source, id: 'below', y: 230 }
  assert.deepEqual(chatForkPosition(source, [source, { ...right, hidden: true }, { ...right, parentId: 'q' }]),
    { x: 356, y: 62 })
  assert.deepEqual(chatForkPosition(source, [source, right]), { x: 28, y: 230 })
  assert.deepEqual(chatForkPosition(source, [below, source, right]), { x: 684, y: 62 })
  const root = { ...source, parentId: null }
  assert.deepEqual(chatForkPosition(root, [root, { ...right, parentId: null }]), { x: -300, y: 62 })
})

test('New siblings keep type order, numeric title order and the ID tiebreaker', () => {
  const entries = [
    { id: 'm10', kind: 'markdown', title: 'Отчёт 10' },
    { id: 'f', kind: 'file', title: '1' },
    { id: 'm2b', kind: 'markdown', title: 'Отчёт 02' },
    { id: 'c', kind: 'chat', title: 'Чат' },
    { id: 'm2a', kind: 'markdown', title: 'Отчёт 2' },
    { id: 'p', kind: 'frame', title: 'Папка' },
  ]
  for (const nested of [false, true]) {
    const placed = placeFolderEntries([], entries, nested)
    assert.deepEqual(placed.map(item => item.id), ['p', 'c', 'm2a', 'm2b', 'm10', 'f'])
    assert.deepEqual(placeFolderEntries([], entries.toReversed(), nested), placed)
  }
})

test('Imported titles keep NFC normalization and the 100-code-point limit', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'orbis-titles-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const long = 'a'.repeat(99) + '🪐'
  writeFileSync(join(root, ' Cafe\u0301.MD'), '')
  writeFileSync(join(root, long + 'Z.PNG'), '')
  const titles = new Map(Array.from(folderEntries(root), item => [item.kind, item.title]))
  assert.equal(titles.get('markdown'), 'Café')
  assert.equal(titles.get('image'), long)
})
