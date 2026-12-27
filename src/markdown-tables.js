import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, Text } from '@codemirror/state';
import { BlockWrapper, Decoration, EditorView, keymap, ViewPlugin } from '@codemirror/view';

// Lezer omits empty TableCell nodes. The delimiters still describe every
// column, including adjacent pipes, and exclude escaped pipes inside a cell.
function rowCells(doc, row) {
  const line = doc.lineAt(row.from);
  const pipes = row.getChildren('TableDelimiter').map(pipe => pipe.from);
  const leading = pipes[0] === row.from;
  const last = line.from + line.text.trimEnd().length - 1;
  const trailing = pipes.at(-1) === last;
  const starts = leading ? pipes : [row.from, ...pipes];
  if (trailing && starts.length > 1) starts.pop();
  return starts.map((start, column) => {
    const left = start + Number(leading || column > 0);
    const right = starts[column + 1] ?? (trailing ? Math.max(last, left) : line.to);
    const text = doc.sliceString(left, right);
    const content = text.trim();
    const from = content ? left + text.length - text.trimStart().length : left + Math.floor(text.length / 2);
    return {
      start: column ? start : line.from,
      end: starts[column + 1] ?? line.to,
      left, right, from, to: from + content.length,
    };
  });
}

function isTable(node) {
  // Leave list and quote prefixes in the surrounding Markdown editor.
  return node?.name === 'Table' && node.parent.name === 'Document';
}

export function tableRowAt(state, pos) {
  const line = state.doc.lineAt(pos);
  const first = line.from + line.text.length - line.text.trimStart().length;
  let row = syntaxTree(state).resolveInner(first, 1);
  while (row && row.name !== 'TableRow' && row.name !== 'TableHeader') row = row.parent;
  if (!isTable(row?.parent)) return null;
  const cells = rowCells(state.doc, row);
  const column = cells.findIndex(cell => pos <= cell.right);
  return { row, cells, column: column < 0 ? cells.length - 1 : column };
}

function tableStyle(doc, table) {
  const divider = table.getChild('TableDelimiter');
  const alignment = doc.sliceString(divider.from, divider.to).trim().replace(/^\||\|$/g, '').split('|')
    .map(part => !part.trim().endsWith(':') ? 'left' : part.trim().startsWith(':') ? 'center' : 'right');

  // Use the same tracks for every row, including when CodeMirror virtualizes
  // a long table. Sample a few rows so short columns stay compact.
  const widths = alignment.map(() => 0);
  let sample = table.firstChild;
  for (let i = 0; sample && i < 12; i++, sample = sample.nextSibling) {
    if (sample.name === 'TableDelimiter') continue;
    rowCells(doc, sample).forEach(({ from, to }, column) => {
      const text = doc.sliceString(from, to).replace(/\]\([^()]*\)/g, ']');
      widths[column] = Math.max(widths[column] ?? 0, text.length);
    });
  }
  const tracks = widths.map(length => {
    if (length <= 3) return widths.length > 2 ? 'minmax(48px, .4fr)' : 'minmax(48px, 1fr)';
    if (length <= 12) return 'minmax(94px, 1fr)';
    if (length <= 40) return 'minmax(144px, 1.5fr)';
    return 'minmax(190px, 2.4fr)';
  });
  return { alignment, style: '--table-columns: ' + tracks.join(' ') };
}

const concealed = Decoration.mark({ class: 'cm-table-separator', attributes: { 'aria-hidden': 'true' } });

function tableDecorations(view) {
  const { state, viewport } = view;
  const { doc } = state;
  const wrappers = [], cells = [], marks = [];
  syntaxTree(state).iterate({
    from: viewport.from, to: viewport.to,
    enter(cursor) {
      if (cursor.name === 'Document') return;
      if (cursor.name !== 'Table') return false;
      const table = cursor.node;
      if (!isTable(table)) return false;
      const { alignment, style } = tableStyle(doc, table);
      wrappers.push(BlockWrapper.create({
        tagName: 'div', attributes: { class: 'cm-live-table', role: 'table', style },
      }).range(doc.lineAt(table.from).from, table.to));
      let row = table.childAfter(Math.max(table.from, viewport.from));
      for (; row && row.from <= viewport.to; row = row.nextSibling) {
        const line = doc.lineAt(row.from);
        if (row.name === 'TableDelimiter') {
          // A cursor restored from source mode may still be on the divider.
          const { head } = state.selection.main;
          if (!view.hasFocus || head < line.from || head > line.to) {
            marks.push(Decoration.line({ class: 'cm-table-divider', attributes: { 'aria-hidden': 'true' } }).range(line.from));
          }
          continue;
        }
        const header = row.name === 'TableHeader';
        marks.push(Decoration.line({ class: 'cm-table-row', attributes: { role: 'row' } }).range(line.from));
        rowCells(doc, row).forEach(({ start, end, left, right, from, to }, column) => {
          const { head } = state.selection.main;
          const active = view.hasFocus && head >= left && head <= right;
          if (active) {
            from = Math.min(from, head);
            to = Math.max(to, head);
          }
          cells.push(Decoration.mark({
            class: 'cm-table-cell' + (active ? ' cm-table-active' : ''),
            attributes: {
              role: header ? 'columnheader' : 'cell',
              'data-column': String(column),
              style: 'text-align:' + (alignment[column] ?? 'left'),
            },
          }).range(start, end));
          if (start < from) marks.push(concealed.range(start, from));
          if (to < end) marks.push(concealed.range(to, end));
        });
      }
      return false;
    },
  });
  return { wrappers: BlockWrapper.set(wrappers), cells: Decoration.set(cells), marks: Decoration.set(marks, true) };
}

const tables = ViewPlugin.fromClass(class {
  constructor(view) {
    this.ranges = tableDecorations(view);
  }

  update(update) {
    if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged
      || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.ranges = tableDecorations(update.view);
    }
  }
}, { decorations: plugin => plugin.ranges.marks });

export function insertTable(view) {
  if (!view || view.state.readOnly || view.composing) return false;
  const { state } = view;
  const { doc, selection } = state;
  const line = doc.lineAt(selection.main.to);
  let block = syntaxTree(state).resolve(line.from + line.text.length - line.text.trimStart().length, 1);
  while (block.parent && block.parent.name !== 'Document') block = block.parent;
  const at = isTable(block) ? block.to : line.to;
  const before = line.length ? '\n\n' : at ? '\n' : '';
  const after = at === doc.length || doc.lineAt(at + 1).length === 0 ? '' : '\n';
  const header = 'Столбец 1';
  const source = before + '| ' + header + ' | Столбец 2 | Столбец 3 |\n| --- | --- | --- |\n|  |  |  |' + after;
  const start = at + before.length + 2;
  view.dispatch({
    changes: { from: at, insert: Text.of(source.split('\n')) },
    selection: { anchor: start, head: start + header.length },
    scrollIntoView: true, userEvent: 'input', annotations: isolateHistory.of('full'),
  });
  view.focus();
  return true;
}

export function moveTableCell(view, direction) {
  const { state } = view;
  if (state.readOnly || view.composing || state.selection.ranges.length !== 1) return false;
  const { head, from, to, empty } = state.selection.main;
  const current = tableRowAt(state, head);
  if (!current) return false;
  const { row, cells, column } = current;
  const here = cells[column];
  if (from < here.start || to > here.end) return false;
  if (direction === 'Backspace') return empty && head <= here.from;
  if (direction === 'Delete') return empty && head >= here.to;
  if (direction === 'ArrowLeft' && (!empty || head > here.from)) return false;
  if (direction === 'ArrowRight' && (!empty || head < here.to)) return false;

  const table = row.parent;
  if (direction === 'Home' || direction === 'End') {
    view.dispatch({ selection: { anchor: direction === 'Home' ? here.from : here.to }, scrollIntoView: true });
    return true;
  }
  if (direction === 'ArrowLeft' && column === 0 && !row.prevSibling) {
    view.dispatch({ selection: { anchor: Math.max(0, state.doc.lineAt(row.from).from - 1) }, scrollIntoView: true });
    return true;
  }
  if (direction === 'exit') {
    const at = table.to;
    const tail = state.doc.sliceString(at, at + 3);
    // Keep an empty line between the grid and the next paragraph, even
    // after typing into the new paragraph.
    const breaks = tail.startsWith('\n\n\n') || tail === '\n\n' ? 0
      : tail.startsWith('\n\n') || tail === '\n' ? 1 : 2;
    view.dispatch({
      changes: breaks ? { from: at, insert: Text.of(Array(breaks + 1).fill('')) } : undefined,
      selection: { anchor: at + 2 }, scrollIntoView: true, annotations: isolateHistory.of('full'),
    });
    return true;
  }
  let next = row;
  let index = column;
  if (direction === 'back' || direction === 'ArrowLeft') {
    index--;
    if (index < 0) {
      next = row.prevSibling;
      if (!next) return false;
      if (next.name === 'TableDelimiter') next = next.prevSibling;
      index = rowCells(state.doc, next).length - 1;
    }
  } else if (direction === 'down' || column === cells.length - 1) {
    next = row.nextSibling;
    if (next?.name === 'TableDelimiter') next = next.nextSibling;
    if (direction !== 'down') index = 0;
  } else {
    index++;
  }
  if (next) {
    const target = next === row ? cells : rowCells(state.doc, next);
    const cell = target[Math.min(index, target.length - 1)];
    const cursor = direction === 'ArrowRight' ? EditorSelection.cursor(cell.from, 1) : EditorSelection.cursor(cell.to, -1);
    view.dispatch({ selection: EditorSelection.create([cursor]), scrollIntoView: true });
  } else if (direction === 'ArrowRight') {
    if (table.to < state.doc.length) view.dispatch({ selection: { anchor: table.to + 1 }, scrollIntoView: true });
  } else {
    const count = rowCells(state.doc, table.firstChild).length;
    const insert = Text.of(['', '|  '.repeat(count) + '|']);
    view.dispatch({
      changes: { from: table.to, insert },
      selection: { anchor: table.to + 3 + Math.min(index, count - 1) * 3 },
      scrollIntoView: true, userEvent: 'input', annotations: isolateHistory.of('full'),
    });
  }
  return true;
}

export const liveTables = [
  tables,
  // Document navigation and vertical movement can land outside the outer
  // pipes. Keep a single caret inside the cell without affecting text ranges.
  EditorState.transactionFilter.of(tr => {
    if (tr.docChanged || !tr.selection?.main.empty || tr.selection.ranges.length !== 1) return tr;
    const { head } = tr.selection.main;
    const current = tableRowAt(tr.startState, head);
    if (!current) return tr;
    const cell = current.cells[current.column];
    if (head >= cell.left && head <= cell.right) return tr;
    return [tr, { selection: { anchor: head < cell.left ? cell.from : cell.to } }];
  }),
  EditorView.blockWrappers.of(view => view.plugin(tables).ranges.wrappers),
  EditorView.outerDecorations.of(view => view.plugin(tables).ranges.cells),
  EditorView.scrollHandler.of(view => {
    // CodeMirror scrolls the editor. Wide tables have their own horizontal scroll.
    if (!view.plugin(tables).ranges.cells.size) return false;
    const cell = view.contentDOM.querySelector('.cm-table-active');
    const table = cell?.closest('.cm-live-table');
    if (table && table.scrollWidth > table.clientWidth) {
      const bounds = table.getBoundingClientRect();
      const rect = cell.getBoundingClientRect();
      if (rect.left < bounds.left) table.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right) table.scrollLeft += rect.right - bounds.right;
    }
    return false;
  }),
  EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== '|' || view.composing || view.state.readOnly) return false;
    const current = tableRowAt(view.state, from);
    if (!current || to > current.cells[current.column].right) return false;
    const prefix = view.state.doc.sliceString(current.cells[current.column].left, from);
    if (/\\+$/.exec(prefix)?.[0].length % 2) return false;
    view.dispatch(view.state.replaceSelection('\\|'), { userEvent: 'input.type', scrollIntoView: true });
    return true;
  }),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const element = event.target.closest('.cm-table-cell');
      if (!element) return false;
      const current = tableRowAt(view.state, view.posAtDOM(element));
      const cell = current?.cells[Number(element.dataset.column)];
      if (!cell) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (cell.from < cell.to && pos >= cell.from && pos <= cell.to) return false;
      view.focus();
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(cell.to, -1)]) });
      return true;
    },
  }),
  keymap.of([
    { key: 'Tab', run: view => moveTableCell(view, 'next'), shift: view => moveTableCell(view, 'back') },
    { key: 'Enter', run: view => moveTableCell(view, 'down') },
    { key: 'Mod-Enter', run: view => moveTableCell(view, 'exit') },
    ...['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace', 'Delete']
      .map(key => ({ key, run: view => moveTableCell(view, key) })),
  ]),
];
