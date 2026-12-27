import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoard, stateFileName } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { collectMarkdownLinks } from '../server/markdown-links.js'

function fixture(root) {
  const nodes = Array.from({ length: 80 }, (_, i) => ({
    id: 'c' + i, kind: 'chat', title: 'Chat ' + i, path: `Chat ${i}.md`, parentId: null, archived: false,
    messages: Array.from({ length: 100 }, (_, j) => ({
      role: j % 2 ? 'user' : 'assistant', text: `Turn ${i} ${j} ` + 'x'.repeat(4096),
    })),
  }))
  for (let i = 0; i < 150; i++) {
    const path = `Note ${i}.md`
    writeFileSync(join(root, path), `# Heading ${i}\n[[Note ${(i + 1) % 150}]]\n`)
    nodes.push({ id: 'n' + i, kind: 'markdown', title: 'Note ' + i, path, parentId: null })
  }
  const edges = ['c1', 'n1', 'c2', 'n2', 'c3', 'n3'].map(source => ({ id: 'e' + source, source, target: 'c0' }))
  writeFileSync(join(root, stateFileName), JSON.stringify({ nodes, edges }))
}

async function compare(board, label, read) {
  // Ignore the metadata option for the baseline, keeping the data and parser identical.
  const full = { ...board, get: () => board.get() }
  const expected = await read(full)
  assert.deepEqual(await read(board), expected)
  const times = [[], []]
  for (let run = 0; run < 11; run++) {
    for (const source of run % 2 ? [board, full] : [full, board]) {
      const start = performance.now()
      const result = await read(source)
      times[source === full ? 0 : 1].push(performance.now() - start)
      assert.deepEqual(result, expected)
    }
  }
  const [before, after] = times.map(values => values.sort((a, b) => a - b)[5].toFixed(2))
  console.log(`${label}  ${before} → ${after} ms`)
}

const root = mkdtempSync(join(tmpdir(), 'orbis-context-'))
try {
  fixture(root)
  const board = createBoard(root)
  console.log('80 chats × 100 messages, 150 notes, 6 linked sources (full → selective snapshot, median of 11)')
  await compare(board, 'Link index', source => collectMarkdownLinks(source, []))
  await compare(board, 'Chat context', source => collectLinkedContext(source, 'c0', root, []))
} finally {
  rmSync(root, { recursive: true, force: true })
}
