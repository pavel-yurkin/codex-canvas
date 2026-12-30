import { memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Table2 } from 'lucide-react';
import { readViewState, saveViewState } from './view-state.js';
import {
  address, asText, columnName, copyRange, keyFor, maxCellLength, maxChanges,
  indexCells, maxCols, maxRows, parseAddress, parseTSV, pendingNumber, selectionRange, tooManyCells,
} from './sheet-grid.js';
import './sheet-grid.css';

const rowHeight = 28;
const colWidth = 136;
const heading = 28;
const origin = { row: 0, col: 0 };
const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 8 });
const clamp = (value, limit) => Math.min(limit - 1, Math.max(0, value));

function useViewport(scroll) {
  const [view, setView] = useState({ row: 0, col: 0, rows: 25, cols: 10 });
  useLayoutEffect(() => {
    const element = scroll.current;
    function measure() {
      const row = Math.max(0, Math.floor(element.scrollTop / rowHeight) - 3);
      const col = Math.max(0, Math.floor(element.scrollLeft / colWidth) - 1);
      const rows = Math.ceil(element.clientHeight / rowHeight) + 7;
      const cols = Math.ceil(element.clientWidth / colWidth) + 3;
      setView(last => last.row === row && last.col === col && last.rows === rows && last.cols === cols
        ? last : { row, col, rows, cols });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [scroll]);
  return view;
}

function readValue(values, edits, row, col, formula = false) {
  const key = keyFor(row, col);
  if (edits.has(key)) return edits.get(key);
  const cell = values.get(key);
  return formula ? cell?.[3] ?? cell?.[2] : cell?.[2] ?? cell?.[3];
}

function summary(values, edits, range) {
  if (range.size === 1) return '';
  const count = 'Ячеек ' + format.format(range.size);
  if (range.size > maxChanges) return count;
  let total = 0;
  let numbers = 0;
  for (let row = range.top; row <= range.bottom; row++) {
    for (let col = range.left; col <= range.right; col++) {
      const value = readValue(values, edits, row, col);
      const number = edits.has(keyFor(row, col)) ? pendingNumber(value) : value;
      if (!Number.isFinite(number)) continue;
      total += number;
      numbers++;
    }
  }
  return numbers ? count + ' · Сумма ' + format.format(total) + ' · Среднее ' + format.format(total / numbers) : count;
}

// Reuse existing rows when scrolling, moving the selection or editing a
// different row. Compare only the visible columns of a changed edit map.
const Row = memo(function Row({ row, columns, values, edits, gutter, left, right, current }) {
  return (
    <div role="row" aria-rowindex={row + 1} className="sheet-row" style={{ top: heading + row * rowHeight }}>
      <div role="rowheader" data-row={row} data-active={left >= 0} style={{ width: gutter }}>{row + 1}</div>
      {columns.map(col => {
        const key = keyFor(row, col);
        const value = readValue(values, edits, row, col);
        const text = asText(value);
        return (
          <div key={col} role="gridcell" data-cell={address({ row, col })} aria-colindex={col + 1}
            data-current={current === col} data-pending={edits.has(key)}
            aria-selected={col >= left && col <= right}
            data-number={typeof value === 'number' || (edits.has(key) && pendingNumber(text) !== undefined)}
            style={{ left: gutter + col * colWidth }} title={text}>{text}</div>
        );
      })}
    </div>
  );
}, (a, b) => {
  if (a.row !== b.row || a.columns !== b.columns || a.values !== b.values || a.gutter !== b.gutter ||
      a.left !== b.left || a.right !== b.right || a.current !== b.current) return false;
  return a.edits === b.edits || a.columns.every(col => {
    const key = keyFor(a.row, col);
    return a.edits.get(key) === b.edits.get(key);
  });
});

const Cells = memo(function Cells({ values, edits, view, rows, cols, gutter, range, active }) {
  const columns = useMemo(() => {
    const list = [];
    for (let col = view.col; col < Math.min(view.col + view.cols, cols); col++) list.push(col);
    return list;
  }, [view.col, view.cols, cols]);
  const visible = [];
  for (let row = view.row; row < Math.min(view.row + view.rows, rows); row++) {
    const selected = row >= range.top && row <= range.bottom;
    visible.push(<Row key={row} row={row} columns={columns} values={values} edits={edits} gutter={gutter}
      left={selected ? range.left : -1} right={selected ? range.right : -1} current={row === active.row ? active.col : -1} />);
  }
  return (
    <>
      <div className="sheet-columns" role="row">
        <div className="sheet-corner" style={{ width: gutter }}><Table2 size={13} aria-hidden="true" /></div>
        {columns.map(col => (
          <div key={col} role="columnheader" data-col={col} data-active={col >= range.left && col <= range.right}
            style={{ left: gutter + col * colWidth }}>{columnName(col)}</div>
        ))}
      </div>
      {visible}
    </>
  );
});

function AddressBox({ range, jump, focusGrid }) {
  const [text, setText] = useState(null);
  return (
    <input className="sheet-address" aria-label="Адрес ячейки или диапазон" value={text ?? range.label}
      title="Перейти к ячейке или диапазону" onFocus={event => event.target.select()} spellCheck={false}
      onChange={event => setText(event.target.value)} onBlur={() => setText(null)}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Enter') jump(event.currentTarget.value);
        focusGrid();
      }} />
  );
}

export default function SheetGrid({ ref, viewId, sheets, changes = [], onChange, readOnly,
  initialSheet = 0, onSheetChange, onEditingChange, focused }) {
  const [index, setIndex] = useState(initialSheet);
  const sheet = clamp(index, sheets.length);
  const current = sheets[sheet];
  const scroll = useRef(null);
  const keys = useRef(null);
  const editor = useRef(null);
  const view = useViewport(scroll);
  const [active, setActive] = useState(() => {
    const saved = viewId && readViewState('cell', viewId);
    if (saved?.sheet !== sheet) return origin;
    return parseAddress(saved.address) ?? origin;
  });
  const [anchor, setAnchor] = useState(active);
  const flushPosition = useRef(null);
  useLayoutEffect(() => {
    if (!viewId) return;
    const remember = () => saveViewState('cell', viewId, { sheet, address: address(active) });
    flushPosition.current = remember;
    const timer = setTimeout(remember, 150);
    window.addEventListener('pagehide', remember);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', remember);
    };
  }, [viewId, sheet, active]);
  useLayoutEffect(() => () => flushPosition.current?.(), []);
  const [error, setError] = useState('');
  const drag = useRef(false);
  const [draft, setDraft] = useState(null);
  const liveDraft = useRef(null);
  const [headerRange, setHeaderRange] = useState(null);
  const range = useMemo(() => headerRange ?? selectionRange(anchor, active), [anchor, active, headerRange]);
  const values = indexCells(current.cells);
  const { edits, usedRows, usedCols } = useMemo(() => {
    const edits = new Map();
    let usedRows = Math.max(1, current.rows);
    let usedCols = Math.max(1, current.cols);
    for (const change of changes) {
      if (change.sheet !== sheet) continue;
      edits.set(keyFor(change.row, change.col), change.value);
      usedRows = Math.max(usedRows, change.row + 1);
      usedCols = Math.max(usedCols, change.col + 1);
    }
    return { edits, usedRows, usedCols };
  }, [changes, sheet, current.rows, current.cols]);
  const rows = Math.min(maxRows, Math.max(100, usedRows + 25, headerRange ? range.bottom + 1 : range.bottom + 16));
  const cols = Math.min(maxCols, Math.max(26, usedCols + 5, headerRange ? range.right + 1 : range.right + 4));
  const gutter = Math.max(50, String(rows).length * 8 + 16);
  const stats = useMemo(() => summary(values, edits, range), [values, edits, range]);
  const raw = asText(readValue(values, edits, active.row, active.col, true));
  const inline = draft?.source === 'cell';

  function focusGrid() {
    // A selected text target enables native macOS copy and paste menu actions.
    keys.current?.focus({ preventScroll: true });
    keys.current?.select();
  }
  useLayoutEffect(() => {
    if (focused && document.activeElement === document.body) focusGrid();
  }, [focused]);
  useLayoutEffect(() => {
    const area = scroll.current;
    const x = active.col * colWidth;
    const y = active.row * rowHeight;
    if (x < area.scrollLeft) area.scrollLeft = x;
    else if (x + gutter + colWidth > area.scrollLeft + area.clientWidth) {
      area.scrollLeft = x + gutter + colWidth - area.clientWidth;
    }
    if (y < area.scrollTop) area.scrollTop = y;
    else if (y + heading + rowHeight > area.scrollTop + area.clientHeight) {
      area.scrollTop = y + heading + rowHeight - area.clientHeight;
    }
  }, [active, sheet, gutter, inline]);
  useLayoutEffect(() => {
    if (!inline) return;
    const field = editor.current;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [inline]);

  function startEdit(source, value = raw) {
    if (readOnly) return;
    if (changes.length >= maxChanges && !edits.has(keyFor(active.row, active.col))) {
      return setError('Сохрани текущие правки. За раз можно изменить до 5000 ячеек.');
    }
    setError('');
    const next = { source, sheet, ...active, value, original: raw };
    liveDraft.current = next;
    setDraft(next);
    onEditingChange?.(true);
  }
  function type(event) {
    const value = event.target.value;
    if (!liveDraft.current) return startEdit('formula', value);
    liveDraft.current = { ...liveDraft.current, value };
    setDraft(liveDraft.current);
  }
  function finish(cancel = false) {
    const item = liveDraft.current;
    if (!item) return;
    liveDraft.current = null;
    setDraft(null);
    onEditingChange?.(false);
    if (!cancel && item.value !== item.original) {
      onChange([{ sheet: item.sheet, row: item.row, col: item.col, value: item.value }]);
    }
  }
  useImperativeHandle(ref, () => ({ commit: () => finish() }));
  // A workspace keyboard shortcut can unmount the grid before the browser
  // dispatches blur. Hand the last edit to the parent in that case as well.
  const commitOnExit = useRef(null);
  useLayoutEffect(() => { commitOnExit.current = finish; });
  useLayoutEffect(() => () => commitOnExit.current?.(), []);

  function select(point, extend = false) {
    const next = { row: clamp(point.row, maxRows), col: clamp(point.col, maxCols) };
    setHeaderRange(null);
    setError('');
    if (!extend) setAnchor(next);
    setActive(next);
  }
  function jump(input) {
    const [first, last = first, extra] = input.split(':');
    const from = parseAddress(first);
    const to = parseAddress(last);
    if (!from || !to || extra !== undefined) return setError('Проверь адрес ячейки или диапазона.');
    select(from);
    select(to, true);
  }
  function editKey(event) {
    if (event.isComposing || event.nativeEvent.isComposing) return;
    const { key } = event;
    if (!['Enter', 'Tab', 'Escape'].includes(key) || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    finish(key === 'Escape');
    focusGrid();
    const step = event.shiftKey ? -1 : 1;
    if (key === 'Enter') select({ row: active.row + step, col: active.col });
    if (key === 'Tab') select({ row: active.row, col: active.col + step });
  }
  function press(event) {
    if (event.button !== 0 || event.target === editor.current) return;
    const cell = event.target.dataset.cell;
    const col = event.target.dataset.col;
    const row = event.target.dataset.row;
    drag.current = false;
    if (!cell && col === undefined && row === undefined) return;
    event.preventDefault();
    finish();
    focusGrid();
    if (cell) {
      drag.current = true;
      select(parseAddress(cell), event.shiftKey);
    } else {
      // Selecting a column must not scroll to the millionth row.
      const area = scroll.current;
      select({ row: Number(row ?? Math.ceil(area.scrollTop / rowHeight)),
        col: Number(col ?? Math.ceil(area.scrollLeft / colWidth)) });
      setHeaderRange(selectionRange({ row: Number(row ?? 0), col: Number(col ?? 0) },
        { row: Number(row ?? (rows - 1)), col: Number(col ?? (cols - 1)) }));
    }
  }
  function extend(event) {
    if (!drag.current || !(event.buttons & 1) || !event.target.dataset.cell) return;
    select(parseAddress(event.target.dataset.cell), true);
  }

  function clear() {
    if (readOnly) return;
    if (range.size > maxChanges) return setError(tooManyCells);
    const batch = [];
    for (let row = range.top; row <= range.bottom; row++) {
      for (let col = range.left; col <= range.right; col++) {
        if (asText(readValue(values, edits, row, col, true))) batch.push({ sheet, row, col, value: '' });
      }
    }
    if (batch.length) onChange(batch);
  }
  function copy(event) {
    if (event.target === editor.current) return;
    event.preventDefault();
    try {
      event.clipboardData.setData('text/plain', copyRange(range, (row, col) => readValue(values, edits, row, col)));
      if (event.type === 'cut') clear();
    } catch (reason) { setError(reason.message); }
  }
  function paste(event) {
    if (event.target === editor.current) return;
    event.preventDefault();
    if (readOnly) return;
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    try {
      let bottom = range.top;
      let right = range.left;
      const batch = parseTSV(text).map(cell => {
        const row = range.top + cell.row;
        const col = range.left + cell.col;
        bottom = Math.max(bottom, row);
        right = Math.max(right, col);
        return { sheet, row, col, value: cell.value };
      });
      if (bottom >= maxRows || right >= maxCols) return setError('Данные выходят за границы листа.');
      if (onChange(batch) === false) return;
      select({ row: range.top, col: range.left });
      select({ row: bottom, col: right }, true);
    } catch (reason) { setError(reason.message); }
  }
  function navigate(event) {
    if (event.target === editor.current || event.nativeEvent.isComposing || event.defaultPrevented) return;
    const { key, shiftKey } = event;
    const mod = event.ctrlKey || event.metaKey;
    if (event.altKey) return;
    let { row, col } = active;
    if (mod && event.code === 'KeyA') {
      event.preventDefault();
      select(origin);
      select({ row: usedRows - 1, col: usedCols - 1 }, true);
      return;
    }
    if (mod && !key.startsWith('Arrow') && key !== 'Home' && key !== 'End') return;
    const step = shiftKey ? -1 : 1;
    switch (key) {
      case 'ArrowLeft': col = mod ? 0 : col - 1; break;
      case 'ArrowRight': col = mod ? usedCols - 1 : col + 1; break;
      case 'ArrowUp': row = mod ? 0 : row - 1; break;
      case 'ArrowDown': row = mod ? usedRows - 1 : row + 1; break;
      case 'Home': col = 0; if (mod) row = 0; break;
      case 'End': col = usedCols - 1; if (mod) row = usedRows - 1; break;
      case 'PageUp':
      case 'PageDown': row += (key === 'PageDown' ? 1 : -1) * Math.max(1, view.rows - 9); break;
      case 'Tab': col += step; break;
      case 'Enter': row += step; break;
      case 'Backspace':
      case 'Delete': event.preventDefault(); clear(); return;
      case 'F2': event.preventDefault(); startEdit('cell'); return;
      case 'Escape':
        if (range.size === 1) return;
        event.preventDefault();
        select(active);
        return;
      default:
        if (key.length === 1) {
          event.preventDefault();
          startEdit('cell', key);
        }
        return;
    }
    event.preventDefault();
    select({ row, col }, shiftKey && key !== 'Tab' && key !== 'Enter');
  }
  const inputProps = { maxLength: maxCellLength, rows: 1, spellCheck: false, value: draft?.value ?? raw,
    onChange: type, onKeyDown: editKey, onBlur: () => finish() };
  return (
    <div className="sheet-grid" style={{ '--sheet-col': colWidth + 'px', '--sheet-row': rowHeight + 'px' }}>
      <div className="sheet-formula">
        <AddressBox range={range} jump={jump} focusGrid={focusGrid} />
        <span aria-hidden="true">ƒx</span>
        <textarea {...inputProps} aria-label="Значение или формула" readOnly={readOnly}
          placeholder={readOnly ? 'Только чтение' : 'Значение или формула'} onFocus={() => startEdit('formula')} />
      </div>
      <div ref={scroll} className="sheet-scroll" role="grid" tabIndex={0} aria-label={current.name}
        aria-readonly={Boolean(readOnly)} aria-rowcount={rows} aria-colcount={cols} aria-multiselectable="true"
        onKeyDown={navigate} onPointerDown={press} onPointerOver={extend} onPointerUp={() => { drag.current = false; }}
        onDoubleClick={event => { if (event.target.dataset.cell) startEdit('cell'); }}
        onCopy={copy} onCut={copy} onPaste={paste}>
        <textarea ref={keys} className="sheet-keys" aria-label={'Ячейка ' + address(active)}
          tabIndex={-1} defaultValue=" " spellCheck={false}
          onChange={event => {
            if (event.nativeEvent.isComposing) return;
            startEdit('cell', event.target.value);
            event.target.value = ' ';
          }} />
        <div className="sheet-surface" style={{ width: gutter + cols * colWidth, height: heading + rows * rowHeight }}>
          <Cells values={values} edits={edits} view={view} rows={rows} cols={cols} gutter={gutter} range={range} active={active} />
          <div className="sheet-range" aria-hidden="true" style={{
            top: heading + range.top * rowHeight, left: gutter + range.left * colWidth,
            width: colWidth * (range.right - range.left + 1), height: rowHeight * (range.bottom - range.top + 1),
          }} />
          {inline && <textarea ref={editor} {...inputProps} className="sheet-editor" aria-label={'Изменить ' + address(active)}
            style={{ top: heading + active.row * rowHeight, left: gutter + active.col * colWidth }} />}
        </div>
      </div>
      <div className="sheet-bottom">
        <div className="sheet-tabs" role="tablist" aria-label="Листы книги">
          {sheets.map((item, i) => <button key={i} type="button" role="tab" aria-selected={i === sheet}
            onClick={() => {
              finish();
              setIndex(i);
              onSheetChange?.(i);
              select(origin);
              focusGrid();
            }}>{item.name}</button>)}
        </div>
        {error ? <div role="alert" className="sheet-warning">{error}</div>
          : stats && <div className="sheet-stats" title={stats}>{stats}</div>}
      </div>
    </div>
  );
}
