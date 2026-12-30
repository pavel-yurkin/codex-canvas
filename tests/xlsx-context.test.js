import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBoard } from '../server/board.js'
import { collectLinkedContext } from '../server/chat-context.js'
import { loadSpreadsheet, saveSpreadsheet } from '../server/spreadsheets.js'
import { blankWorkbook, editWorkbook } from '../server/xlsx.js'

const cell = (row, col, value) => ({ sheet: 0, row, col, value })

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'orbiwise-xlsx-context-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const board = createBoard(root)
  const chat = board.create({ kind: 'chat', title: 'Анализ' })
  async function linked(...nodes) {
    board.setEdges(nodes.map(node => ({ id: node.id, source: node.id, target: chat.id })))
    const context = await collectLinkedContext(board, chat.id, board.getChatFolder(chat.id), [])
    return JSON.parse(context.text.split('\n')[1]).sources
  }
  async function workbook(title, changes, parentId) {
    const bytes = await editWorkbook(await blankWorkbook(), changes)
    return board.create({ kind: 'file', title, extension: '.xlsx', bytes, parentId })
  }
  return { root, board, workbook, linked }
}

test('A direct XLSX link includes the relative path, sheet, A1 addresses, formulas and only the top-left 8×8', async t => {
  const { board, workbook, linked } = await fixture(t)
  const folder = board.create({ kind: 'frame', title: 'Данные' })
  const file = await workbook('План', [
    cell(0, 0, 'План\n2026'), cell(1, 0, '42'), cell(1, 1, '=A2*2'), cell(2, 0, "'=A2*2"),
    cell(7, 7, '0'), cell(0, 8, 'Outside column'), cell(8, 0, 'Outside row'),
  ], folder.id)
  const [book] = await linked(file)
  assert.equal(book.path, 'Данные/План.xlsx')
  assert.equal(book.folder, 'Данные')
  assert.match(book.xlsxEditor.command.at(-1), /\/server\/xlsx-worker\.py$/)
  assert.equal(book.text, 'Sheet "Лист1"\nA1 "План\\n2026"\nA2 42\nB2 =A2*2\nA3 "=A2*2"\nH8 0')
  assert.equal(book.truncated, true)

  const [frame, child] = await linked(folder)
  assert.equal(frame.childCount, 1)
  assert.equal(child.path, book.path)
  assert.equal(child.xlsxEditor, undefined)
  assert.equal(child.text, undefined)
  assert.equal(child.truncated, undefined)
})

test('Unreadable XLSX workbooks remain usable paths when previews fail', async t => {
  const { root, workbook, linked } = await fixture(t)
  const file = await workbook('Повреждённая', [cell(0, 0, 'old')])
  await writeFile(join(root, file.path), 'invalid')
  const [book] = await linked(file)
  assert.equal(book.path, file.path)
  assert.equal(book.text, undefined)
  assert.equal(book.truncated, true)
  assert.equal(book.unavailable, undefined)
})

test('Linked previews reflect both atomic saves and external edits without sharing mutable cells', async t => {
  const { root, board, workbook, linked } = await fixture(t)
  const file = await workbook('Данные', [cell(0, 0, 'Initial'), cell(8, 0, 'Outside')])
  const preview = await loadSpreadsheet(board, file.id, true)
  preview.sheets[0].cells[0][2] = 'Mutated'
  assert.equal((await linked(file))[0].text, 'Sheet "Лист1"\nA1 "Initial"')
  const saved = await saveSpreadsheet(() => board, file.id, { version: preview.version, changes: [cell(0, 0, 'Saved')] })
  assert.equal(saved.sheets[0].cells.length, 2)
  assert.equal((await linked(file))[0].text, 'Sheet "Лист1"\nA1 "Saved"')
  await writeFile(join(root, file.path), await editWorkbook(await blankWorkbook(), [cell(0, 0, 'External')]))
  const [external] = await linked(file)
  assert.equal(external.text, 'Sheet "Лист1"\nA1 "External"')
  assert.equal(external.truncated, undefined)
})

test('XLSX previews share per-source and combined text budgets with the other linked cards', async t => {
  const { board, workbook, linked } = await fixture(t)
  const book = await workbook('Отчёт', [cell(0, 0, 'x'.repeat(6500))])
  const small = await workbook('Итог', [cell(1, 1, 'false')])
  const [first, second] = await linked(book, small)
  assert.equal(first.text.length, 6000)
  assert.equal(first.truncated, true)
  assert.equal(second.text, 'Sheet "Лист1"\nB2 false')
  assert.equal(second.truncated, undefined)

  const notes = [1, 2, 3].map(i => board.create({ kind: 'sticky', title: 'Note ' + i, text: 'a'.repeat(6000) }))
  const sources = await linked(...notes, book, small)
  assert.equal(sources.reduce((sum, item) => sum + (item.text?.length ?? 0), 0), 24000)
  assert.equal(sources.at(-1).path, small.path)
  assert.equal(sources.at(-1).text, undefined)
  assert.equal(sources.at(-1).truncated, true)
})
