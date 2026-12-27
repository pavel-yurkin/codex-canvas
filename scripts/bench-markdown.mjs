import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectMarkdownLinks } from '../server/markdown-links.js'
import { createNoteLinkIndex } from '../src/note-links.js'
import { notePreview } from '../src/note-preview.js'

const count = 1000
const root = realpathSync(mkdtempSync(join(tmpdir(), 'orbis-markdown-bench-')))
const nodes = Array.from({ length: count }, (_, id) => ({
  id: String(id), title: 'Заметка ' + (id * 719 % count), kind: 'markdown', path: `group-${id % 10}/note-${id}.md`,
}))
const board = { get: () => ({ root, nodes: structuredClone(nodes) }) }
const body = [
  '## План анализа',
  '',
  'Сравнить **конверсию** по платформам и версиям приложения.',
  '',
  '- [x] _Результаты_ за месяц',
  '- [ ] Выбор контрольной группы',
  '',
  '`[[ignored]]`',
  '',
].join('\n').repeat(16)

function writeNote(id, revision = 0) {
  const links = `[[note-${(id + 1 + revision) % count}]] [детали](note-${(id + 3) % count}.md)`
  writeFileSync(join(root, nodes[id].path), `# ${id}.${revision}\n\n${links}\n\n${body}`)
}

async function measure(label, runs, run) {
  const times = []
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    await run(i)
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const sample = runs > 1 ? ` (median of ${runs})` : ''
  console.log(`${label}${sample} ${times[Math.floor(runs / 2)].toFixed(2)} ms`)
}

try {
  for (let group = 0; group < 10; group++) mkdirSync(join(root, 'group-' + group))
  for (let id = 0; id < count; id++) writeNote(id)
  async function scan(revision = 0) {
    const { documents, edges } = await collectMarkdownLinks(board, [])
    assert.equal(documents.length, count)
    assert.equal(edges.length, count * 2)
    assert.equal(documents[0].heading, '0.' + revision)
    assert.ok(edges.some(edge => edge.source === '0' && edge.target === String(1 + revision)))
  }
  await measure('First scan of 1,000 notes', 1, () => scan())
  await measure('Rescan of 1,000 notes', 7, () => scan())
  await measure('Edit one note and rescan', 7, i => {
    const revision = (i + 1) % 2
    writeNote(0, revision)
    return scan(revision)
  })
  const index = createNoteLinkIndex(nodes)
  await measure('20 completion queries', 9, () => {
    for (let i = 0; i < 20; i++) {
      const suggestions = index.suggest(nodes[i].path, 'зам')
      assert.equal(suggestions[0].path.split('/')[0], 'group-' + i % 10)
    }
  })
  const plain = 'Обычный текст без заголовков.\n'.repeat(10000)
  await measure('Preview title of a plain note', 9, () => assert.equal(notePreview(plain).heading, ''))
} finally {
  rmSync(root, { recursive: true, force: true })
}
