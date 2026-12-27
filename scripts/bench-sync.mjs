import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoard, stateFileName } from '../server/board.js'

// Exercise first discovery and an unchanged refresh with the same disk contents.
// The thread metadata is synthetic. No CLI, user board, or server is involved.
const root = mkdtempSync(join(tmpdir(), 'orbis-sync-'))
const threads = []
const first = []
const refresh = []
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2)

try {
  for (let group = 0; group < 10; group++) {
    const folder = `Project ${group}`
    mkdirSync(join(root, folder))
    for (let index = 0; index < 300; index++) {
      const extension = ['md', 'md', 'md', 'csv', 'png'][index % 5]
      writeFileSync(join(root, folder, `Note ${index}.${extension}`), '')
    }
    for (let index = 0; index < 60; index++) {
      threads.push({ id: `${group}-${index}`, title: `Чат ${index * 17 % 60}`, folder })
    }
  }

  for (let run = 0; run < 10; run++) {
    const board = createBoard(root)
    const start = performance.now()
    const initial = board.syncFolder({ threads })
    const middle = performance.now()
    const repeated = board.syncFolder({ threads })
    const end = performance.now()
    assert.equal(initial.nodes.length, 3610)
    assert.deepEqual(repeated, initial)
    if (run > 0) {
      first.push(middle - start)
      refresh.push(end - middle)
    }
    unlinkSync(join(root, stateFileName))
  }
  console.log(`3,000 files, 600 chats, 10 folders (median of 9 runs, ms)\nFirst sync ${median(first)}\nUnchanged refresh ${median(refresh)}`)
} finally {
  rmSync(root, { recursive: true, force: true })
}
