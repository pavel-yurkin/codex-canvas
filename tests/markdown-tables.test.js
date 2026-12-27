import assert from 'node:assert/strict'
import { test } from 'node:test'
import { history, redo, undo } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { GFM } from '@lezer/markdown'
import { insertTable, liveTables, moveTableCell, tableRowAt } from '../src/markdown-tables.js'
import { wikiMarkdown } from '../src/wiki-markdown-syntax.js'

function editor(doc, separator = '\n', readOnly = false) {
  const view = {
    state: EditorState.create({
      doc, extensions: [
        history(), markdown({ extensions: [GFM, wikiMarkdown] }), liveTables,
        EditorState.lineSeparator.of(separator), EditorState.readOnly.of(readOnly),
      ],
    }),
    focus() {},
    dispatch(spec) { view.state = spec.state ?? view.state.update(spec).state },
    select(anchor, head = anchor) { view.dispatch({ selection: { anchor, head } }) },
    type(text) { view.dispatch(view.state.replaceSelection(text)) },
    current() { return tableRowAt(view.state, view.state.selection.main.head) },
    move(direction) { return moveTableCell(view, direction) },
  }
  return view
}

const example = '| № | Проект | Итог |\n| ---: | :---: | --- |\n| 1 | [Игра](game.md) |  |\n| 2 || a\\|b |'

test('Markdown delimiters account for empty cells, escaped pipes and optional outer pipes', () => {
  for (const [source, expected] of [
    [example, ['2', '', 'a\\|b']],
    ['Имя | Заметка | Ссылка\n---|---|---\n**Имя** | [[Проект]] | [Пример](file.md)', ['**Имя**', '[[Проект]]', '[Пример](file.md)']],
    ['| a | b |\n| --- | --- |\n|||', ['', '']],
  ]) {
    const { state } = editor(source)
    const { cells } = tableRowAt(state, state.doc.length)
    assert.deepEqual(cells.map(({ from, to }) => state.sliceDoc(from, to)), expected)
    for (const [column, cell] of cells.entries()) {
      assert.equal(tableRowAt(state, cell.from).column, column)
      assert.equal(tableRowAt(state, cell.to).column, column)
    }
  }
})

test('Tab, Shift+Tab and Enter skip the divider and edit just the destination cell', () => {
  const view = editor(example)
  view.select(example.indexOf('Итог'))
  assert.ok(view.move('next'))
  assert.equal(view.current().column, 0)
  assert.equal(view.current().row.name, 'TableRow')
  assert.ok(view.move('back'))
  assert.equal(view.current().row.name, 'TableHeader')
  assert.equal(view.current().column, 2)
  assert.ok(view.move('down'))
  assert.ok(view.move('Backspace'))
  assert.ok(view.move('Delete'))
  view.type('Открыт')
  assert.equal(view.state.sliceDoc(), example.replace('|  |', '| Открыт |'))
  assert.equal(view.move('Backspace'), false)
  assert.ok(view.move('ArrowRight'))
  assert.equal(view.current().column, 0)
  assert.ok(view.move('ArrowLeft'))
  assert.equal(view.current().column, 2)
  assert.ok(view.move('next'))
  assert.ok(view.move('next'))
  view.type('Демо')
  assert.match(view.state.sliceDoc(), /\| 2 \|Демо\|/)
})

test('document and cell navigation keep typing inside the grid', () => {
  const view = editor(example)
  view.select(0)
  view.type('a')
  view.select(view.state.doc.length)
  view.type('b')
  assert.ok(view.move('Home'))
  view.type('c')
  assert.ok(view.move('End'))
  view.type('d')
  assert.equal(view.state.sliceDoc(), example.replace('№', 'a№').replace('a\\|b', 'ca\\|bbd'))
})

test('appending rows preserves CRLF, surrounding text, history and the current column', () => {
  for (const direction of ['next', 'down']) {
    const source = example.replaceAll('\n', '\r\n') + '\r\n\r\n# Далее'
    const view = editor(source, '\r\n')
    view.select(example.indexOf('a\\|b'))
    assert.ok(view.move(direction))
    assert.equal(view.current().column, direction === 'next' ? 0 : 2)
    assert.equal(view.state.sliceDoc(), source.replace('\r\n\r\n', '\r\n|  |  |  |\r\n\r\n'))
    const appended = view.state.sliceDoc()
    view.type('Да')
    assert.ok(view.state.sliceDoc().includes(direction === 'next' ? '| Да |  |  |' : '|  |  | Да |'))
    assert.ok(undo(view))
    assert.equal(view.state.sliceDoc(), appended)
    assert.ok(undo(view))
    assert.equal(view.state.sliceDoc(), source)
    assert.ok(redo(view))
    assert.equal(view.state.sliceDoc(), appended)
  }
})

test('leaving the grid keeps the next paragraph and existing heading outside it', () => {
  for (const tail of ['', '\n', '\n\n', '\n# Далее', '\n\n# Далее', '\n\n\n# Далее']) {
    const view = editor(example + tail)
    assert.ok(view.move('exit'))
    view.type('Текст')
    assert.equal(view.current(), null)
    assert.equal(view.state.sliceDoc(), example + '\n\nТекст' + (tail.includes('#') ? '\n# Далее' : ''))
  }
})

test('insertion selects the first heading without replacing notes or splitting an existing table', () => {
  for (const source of ['', 'До', example]) {
    const view = editor(source)
    assert.ok(insertTable(view))
    assert.equal(view.current().row.name, 'TableHeader')
    assert.equal(view.current().cells.length, 3)
    view.type('Игра')
    assert.equal(view.state.sliceDoc(), (source ? source + '\n\n' : '') +
      '| Игра | Столбец 2 | Столбец 3 |\n| --- | --- | --- |\n|  |  |  |')
  }
})

test('normal Markdown, code, nested quotes, cross-cell selections and read-only documents keep their key handling', () => {
  for (const source of ['a | b\ntext', '```\n' + example + '\n```', '> ' + example.replaceAll('\n', '\n> ')]) {
    const view = editor(source)
    view.select(source.indexOf('|'))
    assert.equal(view.current(), null)
    assert.equal(view.move('down'), false)
  }
  const view = editor(example)
  view.select(2, example.length)
  assert.equal(view.move('next'), false)
  const locked = editor(example, '\n', true)
  assert.equal(locked.move('down'), false)
  assert.equal(insertTable(locked), false)
  assert.equal(locked.state.sliceDoc(), example)
})
