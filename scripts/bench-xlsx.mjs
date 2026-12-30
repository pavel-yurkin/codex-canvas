import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBoard } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { loadSpreadsheet, saveSpreadsheet } from '../server/spreadsheets.js'
import { blankWorkbook } from '../server/xlsx.js'

// Build a real workbook outside the timed operations. Each trial has unique
// content, so only the second preview and the linked chat hit the same cache.
function fixture(blank, count, trial) {
  const script = `
import io, sys, zipfile
rows = []
for r in range(1, int(sys.argv[1]) // 10 + 1):
    label = f'<c r="A{r}" t="inlineStr"><is><t>Row {sys.argv[2]}</t></is></c>'
    values = ''.join(f'<c r="{chr(65+c)}{r}"><v>{r*10+c}</v></c>' for c in range(1, 10))
    rows.append(f'<row r="{r}">{label}{values}</row>')
data = ('<sheetData>' + ''.join(rows) + '</sheetData>').encode()
out = io.BytesIO()
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as source, zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED) as target:
    for name in source.namelist():
        part = source.read(name)
        if name == 'xl/worksheets/sheet1.xml':
            part = part.replace(b'<sheetData/>', data)
        target.writestr(name, part)
sys.stdout.buffer.write(out.getvalue())
`
  return execFileSync('python3', ['-I', '-S', '-c', script, String(count), String(trial)], {
    input: blank, maxBuffer: 8 * 1024 * 1024,
  })
}

async function measure(board, chat, blank, count) {
  const times = {}
  async function timed(label, operation) {
    const start = performance.now()
    const result = await operation()
    const duration = performance.now() - start
    times[label] ??= []
    times[label].push(duration)
    return result
  }

  for (let trial = 0; trial < 3; trial++) {
    const bytes = fixture(blank, count, trial)
    const file = board.create({ kind: 'file', title: `Data ${count}-${trial}`, extension: '.xlsx', bytes })
    board.setEdges([{ id: file.id, source: file.id, target: chat.id }])
    const preview = () => loadSpreadsheet(board, file.id, true)
    const first = await timed('Cold preview', preview)
    assert.equal(first.sheets[0].cells.length, 64)
    assert.deepEqual(await timed('Repeat preview', preview), first)

    const context = await timed('Linked context', () =>
      collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), []))
    assert.ok(context.text.includes('Row ' + trial))
    const book = await timed('Full read', () => loadSpreadsheet(board, file.id))
    assert.equal(book.sheets[0].cells.length, count)
    assert.equal(book.version, first.version)

    const changes = [{ row: 0, col: 0, value: 'Changed', sheet: 0 }]
    const saved = await timed('Save one cell', () =>
      saveSpreadsheet(() => board, file.id, { version: book.version, changes }))
    assert.equal(saved.sheets[0].cells[0][2], 'Changed')
    assert.notEqual(saved.version, book.version)
    const check = await timed('Preview after save', preview)
    assert.equal(check.sheets[0].cells[0][2], 'Changed')
    assert.equal(check.version, saved.version)
    const persisted = await readFile(board.getReferencePath(file.id).absolute)
    assert.equal(createHash('sha256').update(persisted).digest('hex'), saved.version)
  }

  const medians = Object.entries(times).map(([label, values]) => [label, +values.sort((a, b) => a - b)[1].toFixed(2)])
  return { Cells: count, ...Object.fromEntries(medians) }
}

const root = await mkdtemp(join(tmpdir(), 'orbiwise-bench-xlsx-'))
try {
  const board = createBoard(root)
  const chat = board.create({ kind: 'chat', title: 'Linked workbook' })
  const blank = await blankWorkbook()
  const results = []
  for (const count of [10_000, 100_000]) results.push(await measure(board, chat, blank, count))
  console.log('Local XLSX server calls, 1 text and 9 numeric columns, median of 3 runs in ms')
  console.table(results)
} finally {
  await rm(root, { recursive: true, force: true })
}
