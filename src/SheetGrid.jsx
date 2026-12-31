import { memo, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ban, Check, ImagePlus, PaintBucket, Table2 } from 'lucide-react';
import { canvasColors } from './canvas-colors.js';
import { calculateSpreadsheet } from './spreadsheet-formulas.js';
import { readViewState, saveViewState } from './view-state.js';
import { maxSpreadsheetImageBytes } from './spreadsheets.js';
import {
  address, asText, cellDisplayStyle, changesCellContent, columnName, copyRange, keyFor, maxCellLength, maxChanges,
  indexCells, maxCols, maxRows, maxSheetColumnWidth, maxSheetRowHeight, minSheetColumnWidth,
  minSheetRowHeight, parseAddress, parseTSV, pendingNumber, selectionRange,
  sheetColumnLayout, sheetRowHeight, sheetRowLayout, tooManyCells,
} from './sheet-grid.js';
import './sheet-grid.css';

const heading = sheetRowHeight;
const imageTypes = ['image/png', 'image/jpeg'];
const imageData = /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,/u;
const imageLabel = cell => 'Изображение в ' + cell;
const origin = { row: 0, col: 0 };
const format = new Intl.NumberFormat('ru', { maximumFractionDigits: 8 });
const clamp = (value, limit) => Math.min(limit - 1, Math.max(0, value));
const resizeHandle = '.sheet-column-resize, .sheet-row-resize';
const resizeAxis = handle => handle.dataset.row === undefined ? 'col' : 'row';
const resizeSize = (axis, size) => axis === 'row'
  ? Math.min(maxSheetRowHeight, Math.max(minSheetRowHeight, Math.round(size)))
  : Math.min(maxSheetColumnWidth, Math.max(minSheetColumnWidth, Math.round(size)));
const pointerPosition = (event, axis) => axis === 'row' ? event.clientY : event.clientX;
const verticalAlignment = { top: 'flex-start', bottom: 'flex-end' };

function useViewport(scroll, rowLayout, columnLayout, gutter) {
  const [view, setView] = useState({ row: 0, col: 0, rows: 25, cols: 10 });
  useLayoutEffect(() => {
    const element = scroll.current;
    function measure() {
      const row = Math.max(0, rowLayout.at(element.scrollTop) - 3);
      const col = Math.max(0, columnLayout.at(element.scrollLeft) - 1);
      const rows = rowLayout.at(element.scrollTop + Math.max(0, element.clientHeight - heading)) - row + 4;
      const cols = columnLayout.at(element.scrollLeft + Math.max(0, element.clientWidth - gutter)) - col + 3;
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
  }, [scroll, rowLayout, columnLayout, gutter]);
  return view;
}

function readValue({ values, edits, images, formulas }, key, formula = false) {
  if (images.has(key)) return undefined;
  if (!formula && formulas.has(key)) return formulas.get(key);
  const pending = edits.get(key)?.value;
  if (pending !== undefined) return pending;
  const cell = values.get(key);
  return formula ? cell?.[3] ?? cell?.[2] : cell?.[2] ?? cell?.[3];
}

function readFill({ fills, edits }, key) {
  const pending = edits.get(key)?.fill;
  return pending === undefined ? fills?.get(key)?.[2] : pending;
}

function overflowWidth(data, row, columns, index, columnLayout) {
  const start = columns[index];
  let end = index + 1;
  for (; end < columns.length; end++) {
    const key = keyFor(row, columns[end]);
    const value = readValue(data, key, true);
    if ((value !== undefined && value !== '') || data.images.has(key) || readFill(data, key)) break;
  }
  if (end <= index + 1) return undefined;
  return columnLayout.top(columns[end - 1] + 1) - columnLayout.top(start);
}

function summary(data, range) {
  if (range.size === 1) return '';
  const count = 'Ячеек ' + format.format(range.size);
  if (range.size > maxChanges) return count;
  let total = 0;
  let numbers = 0;
  for (let row = range.top; row <= range.bottom; row++) {
    for (let col = range.left; col <= range.right; col++) {
      const key = keyFor(row, col);
      const value = readValue(data, key);
      const number = typeof value === 'number' ? value : data.edits.get(key)?.value !== undefined ? pendingNumber(value) : undefined;
      if (!Number.isFinite(number)) continue;
      total += number;
      numbers++;
    }
  }
  return numbers ? count + ' · Сумма ' + format.format(total) + ' · Среднее ' + format.format(total / numbers) : count;
}

// Reuse existing rows when scrolling, moving the selection or editing a
// different row. Compare only the visible columns of a changed edit map.
const Row = memo(function Row({ row, columns, columnLayout, data, top, height, gutter, left, right, current, readOnly }) {
  return (
    <div role="row" aria-rowindex={row + 1} className="sheet-row" style={{ top, '--sheet-row': height + 'px' }}>
      <div role="rowheader" aria-label={String(row + 1)} data-row={row} data-active={left >= 0} style={{ width: gutter }}>
        {row + 1}
        {!readOnly && <button type="button" className="sheet-row-resize" data-row={row} tabIndex={current >= 0 ? 0 : -1}
          aria-label={`Изменить высоту строки ${row + 1}`} title={`Высота строки ${row + 1}`} />}
      </div>
      {columns.map((col, index) => {
        const key = keyFor(row, col);
        const cell = address({ row, col });
        const image = data.images.get(key);
        const value = readValue(data, key);
        const text = asText(value);
        const format = data.cellFormats?.[data.formatted?.get(key)?.[2]];
        const extendText = data.paper && !format?.wrap && (!format?.horizontal || format.horizontal === 'left') &&
          typeof value === 'string' && value.length > 0;
        const spanWidth = extendText ? overflowWidth(data, row, columns, index, columnLayout) : undefined;
        return (
          <div key={col} role="gridcell" data-cell={cell} aria-colindex={col + 1}
            data-current={current === col} data-pending={data.edits.has(key)} data-image={Boolean(image)}
            aria-selected={col >= left && col <= right}
            data-number={typeof value === 'number' || (data.edits.get(key)?.value !== undefined && pendingNumber(text) !== undefined)}
            data-wrap={format?.wrap} data-overflow-text={Boolean(spanWidth)}
            style={{ left: gutter + columnLayout.top(col), width: columnLayout.height(col),
              alignItems: verticalAlignment[format?.vertical], ...cellDisplayStyle(readFill(data, key), format, data.paper) }}
            title={image ? imageLabel(cell) : text}>
            {image ? <img src={image} alt={imageLabel(cell)} draggable={false} /> :
              <span className="sheet-cell-content" style={spanWidth ? { '--sheet-text-span': spanWidth + 'px' } : undefined}>
                {text}
              </span>}
          </div>
        );
      })}
    </div>
  );
}, (a, b) => {
  if (a.row !== b.row || a.columns !== b.columns || a.columnLayout !== b.columnLayout || a.readOnly !== b.readOnly ||
      a.data.values !== b.data.values || a.data.paper !== b.data.paper || a.data.formatted !== b.data.formatted ||
      a.data.cellFormats !== b.data.cellFormats || a.gutter !== b.gutter ||
      a.top !== b.top || a.height !== b.height || a.left !== b.left || a.right !== b.right || a.current !== b.current) return false;
  return a.data === b.data || a.columns.every(col => {
    const key = keyFor(a.row, col);
    return a.data.edits.get(key) === b.data.edits.get(key) &&
      a.data.images.get(key) === b.data.images.get(key) && a.data.formulas.get(key) === b.data.formulas.get(key) &&
      readFill(a.data, key) === readFill(b.data, key);
  });
});

const Cells = memo(function Cells({ data, rowLayout, columnLayout, view, rows, cols, gutter, range, active, readOnly }) {
  const columns = useMemo(() => {
    const list = [];
    for (let col = view.col; col < Math.min(view.col + view.cols, cols); col++) list.push(col);
    return list;
  }, [view.col, view.cols, cols]);
  const visible = [];
  for (let row = view.row; row < Math.min(view.row + view.rows, rows); row++) {
    const selected = row >= range.top && row <= range.bottom;
    visible.push(<Row key={row} row={row} columns={columns} columnLayout={columnLayout} data={data} gutter={gutter}
      top={heading + rowLayout.top(row)} height={rowLayout.height(row)} readOnly={readOnly}
      left={selected ? range.left : -1} right={selected ? range.right : -1} current={row === active.row ? active.col : -1} />);
  }
  return (
    <>
      <div className="sheet-columns" role="row">
        <div className="sheet-corner" style={{ width: gutter }}><Table2 size={13} aria-hidden="true" /></div>
        {columns.map(col => (
          <div key={col} role="columnheader" aria-label={columnName(col)} data-col={col} data-active={col >= range.left && col <= range.right}
            style={{ left: gutter + columnLayout.top(col), width: columnLayout.height(col) }}>
            {columnName(col)}
            {!readOnly && <button type="button" className="sheet-column-resize" data-col={col} tabIndex={col === active.col ? 0 : -1}
              aria-label={`Изменить ширину столбца ${columnName(col)}`} title={`Ширина столбца ${columnName(col)}`} />}
          </div>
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

function FillPalette({ fill, disabled, onApply }) {
  const [hex, setHex] = useState(null);
  const open = hex !== null;
  const panelId = useId();
  const box = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      if (!box.current?.contains(event.target)) setHex(null);
    }
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [open]);

  function apply(color) {
    setHex(null);
    onApply(color);
  }

  return <div ref={box} onKeyDown={event => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    setHex(null);
    trigger.current?.focus();
  }}>
    <button ref={trigger} type="button" className="button outline sheet-fill-trigger" aria-label="Цвет заливки" title="Цвет заливки"
      aria-expanded={open && !disabled} aria-controls={open && !disabled ? panelId : undefined} disabled={disabled}
      onClick={() => setHex(open ? null : fill ?? '#F3D577')}>
      <PaintBucket size={16} aria-hidden="true" />
      <span>Заливка</span>
    </button>
    {open && !disabled && <div id={panelId} className="sheet-fill-palette" role="group" aria-label="Заливка ячеек">
      <div className="sheet-fill-swatches">
        {canvasColors.map(({ label, hex }) => <button key={hex} type="button" className="sheet-fill-swatch"
          title={label} aria-label={label} aria-pressed={fill?.toUpperCase() === hex.toUpperCase()}
          style={{ backgroundColor: hex }} onClick={() => apply(hex)} />)}
      </div>
      <div className="sheet-fill-actions">
        <button type="button" className="icon-btn" title="Без заливки" aria-label="Без заливки" onClick={() => apply(null)}>
          <Ban size={15} aria-hidden="true" />
        </button>
        <input type="color" aria-label="Свой цвет заливки" title="Свой цвет заливки" value={hex} onChange={event => setHex(event.target.value)} />
        <button type="button" className="icon-btn" title="Применить цвет" aria-label="Применить цвет" onClick={() => apply(hex)}>
          <Check size={16} aria-hidden="true" />
        </button>
      </div>
    </div>}
  </div>;
}

export default function SheetGrid({ ref, viewId, sheets, changes = [], onChange, readOnly, fillToolbar,
  initialSheet = 0, initialCell, onSheetChange, onEditingChange, focused }) {
  const [index, setIndex] = useState(initialCell?.sheet ?? initialSheet);
  const sheet = clamp(index, sheets.length);
  useLayoutEffect(() => { onSheetChange?.(sheet); }, [sheet, onSheetChange]);
  const current = sheets[sheet];
  const scroll = useRef(null);
  const keys = useRef(null);
  const editor = useRef(null);
  const imageInput = useRef(null);
  const imageTarget = useRef(null);
  const imageReaders = useRef(new Map());
  const [active, setActive] = useState(() => {
    if (initialCell) return { row: clamp(initialCell.row, maxRows), col: clamp(initialCell.col, maxCols) };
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
  const resize = useRef(null);
  const [resizeGuide, setResizeGuide] = useState(null);
  const [draft, setDraft] = useState(null);
  const liveDraft = useRef(null);
  const [headerRange, setHeaderRange] = useState(null);
  const range = useMemo(() => headerRange ?? selectionRange(anchor, active), [anchor, active, headerRange]);
  const values = indexCells(current.cells);
  const fills = current.fills && indexCells(current.fills);
  const formatted = current.formatCells && indexCells(current.formatCells);
  const { cellFormats } = current;
  const paper = current.showGridLines === false;
  const calculation = useMemo(() => calculateSpreadsheet(sheets, changes), [sheets, changes]);
  const formulas = useMemo(() => {
    const result = new Map();
    const prefix = sheet + ':';
    for (const [cell, value] of calculation) {
      if (!cell.startsWith(prefix)) continue;
      const [row, col] = cell.slice(prefix.length).split(':').map(Number);
      result.set(keyFor(row, col), value);
    }
    return result;
  }, [calculation, sheet]);
  const { edits, images, rowHeights, columnWidths, usedRows, usedCols } = useMemo(() => {
    const edits = new Map();
    const images = new Map();
    const rowHeights = new Map(current.rowHeights);
    const columnWidths = new Map();
    let usedRows = Math.max(1, current.rows);
    let usedCols = Math.max(1, current.cols);
    for (const [row, col, source] of current.images ?? []) {
      if (!imageData.test(source)) continue;
      images.set(keyFor(row, col), source);
      usedRows = Math.max(usedRows, row + 1);
      usedCols = Math.max(usedCols, col + 1);
    }
    for (const change of changes) {
      if (change.sheet !== sheet) continue;
      if (change.height !== undefined) {
        rowHeights.set(change.row, change.height);
        continue;
      }
      if (change.width !== undefined) {
        columnWidths.set(change.col, change.width);
        continue;
      }
      const key = keyFor(change.row, change.col);
      edits.set(key, change);
      if (changesCellContent(change)) {
        if (change.image && imageData.test(change.image)) images.set(key, change.image);
        else images.delete(key);
      }
      usedRows = Math.max(usedRows, change.row + 1);
      usedCols = Math.max(usedCols, change.col + 1);
    }
    return { edits, images, rowHeights, columnWidths, usedRows, usedCols };
  }, [changes, sheet, current]);
  const data = useMemo(() => ({ values, fills, edits, images, formulas, paper, formatted, cellFormats }),
    [values, fills, edits, images, formulas, paper, formatted, cellFormats]);
  const rowLayout = useMemo(() => sheetRowLayout(images, rowHeights), [images, rowHeights]);
  const columnLayout = useMemo(() => sheetColumnLayout(current.columnWidths, columnWidths), [current.columnWidths, columnWidths]);
  const rows = Math.min(maxRows, Math.max(100, usedRows + 25, headerRange ? range.bottom + 1 : range.bottom + 16));
  const cols = Math.min(maxCols, Math.max(26, usedCols + 5, headerRange ? range.right + 1 : range.right + 4));
  const gutter = Math.max(50, String(rows).length * 8 + 16);
  const view = useViewport(scroll, rowLayout, columnLayout, gutter);
  const stats = useMemo(() => summary(data, range), [data, range]);
  const activeKey = keyFor(active.row, active.col);
  const raw = asText(readValue(data, activeKey, true));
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
    const x = columnLayout.top(active.col);
    const y = rowLayout.top(active.row);
    const width = columnLayout.height(active.col);
    const height = rowLayout.height(active.row);
    const viewWidth = Math.max(0, area.clientWidth - gutter);
    const viewHeight = Math.max(0, area.clientHeight - heading);
    if (x < area.scrollLeft || width > viewWidth) area.scrollLeft = x;
    else if (x + width > area.scrollLeft + viewWidth) area.scrollLeft = x + width - viewWidth;
    if (y < area.scrollTop || height > viewHeight) area.scrollTop = y;
    else if (y + height > area.scrollTop + viewHeight) area.scrollTop = y + height - viewHeight;
    // Resizing a header must not scroll back to an offscreen active cell.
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
      changeCells([{ sheet: item.sheet, row: item.row, col: item.col, value: item.value }]);
    }
  }
  useImperativeHandle(ref, () => ({
    commit: () => finish(),
    hasPendingEdit: () => liveDraft.current !== null || resize.current !== null,
    hasPendingImages: () => imageReaders.current.size > 0,
    async waitForImages() {
      while (imageReaders.current.size) {
        await Promise.all(Array.from(imageReaders.current.values(), entry => entry.done));
      }
    },
  }));
  // A workspace keyboard shortcut can unmount the grid before the browser
  // dispatches blur. Hand the last edit to the parent in that case as well.
  const commitOnExit = useRef(null);
  useLayoutEffect(() => { commitOnExit.current = finish; });
  useLayoutEffect(() => () => commitOnExit.current?.(), []);
  useLayoutEffect(() => {
    const readers = imageReaders.current;
    return () => {
      const pending = [...readers.values()];
      readers.clear();
      for (const { reader } of pending) reader.abort();
    };
  }, []);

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
  function applySize(axis, index, original, size) {
    if (size === original) return;
    onChange([{ sheet, [axis]: index, [axis === 'row' ? 'height' : 'width']: size }]);
  }
  function startResize(event, handle) {
    if (readOnly || resize.current) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
    focusGrid();
    const axis = resizeAxis(handle);
    const index = Number(handle.dataset[axis]);
    const original = (axis === 'row' ? rowLayout : columnLayout).height(index);
    const bounds = handle.parentElement.getBoundingClientRect();
    const scale = (axis === 'row' ? bounds.height : bounds.width) / original || 1;
    const start = pointerPosition(event, axis);
    resize.current = { axis, index, original, scale, start, pointer: event.pointerId, sheet };
    setResizeGuide({ axis, index, size: original });
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerSize(event, gesture) {
    const distance = (pointerPosition(event, gesture.axis) - gesture.start) / gesture.scale;
    return resizeSize(gesture.axis, gesture.original + distance);
  }
  function moveResize(event) {
    const gesture = resize.current;
    if (gesture?.pointer !== event.pointerId) return;
    const size = pointerSize(event, gesture);
    setResizeGuide(current => current?.size === size ? current : { axis: gesture.axis, index: gesture.index, size });
  }
  function finishResize(event, cancel = false) {
    const gesture = resize.current;
    if (gesture?.pointer !== event.pointerId) return;
    resize.current = null;
    setResizeGuide(null);
    if (!cancel && !readOnly && gesture.sheet === sheet) {
      applySize(gesture.axis, gesture.index, gesture.original, pointerSize(event, gesture));
    }
  }
  function press(event) {
    if (event.button !== 0 || event.target === editor.current) return;
    const handle = event.target.closest(resizeHandle);
    if (handle) {
      drag.current = false;
      return startResize(event, handle);
    }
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
      select({ row: Number(row ?? rowLayout.at(area.scrollTop)),
        col: Number(col ?? columnLayout.at(area.scrollLeft)) });
      setHeaderRange(selectionRange({ row: Number(row ?? 0), col: Number(col ?? 0) },
        { row: Number(row ?? (rows - 1)), col: Number(col ?? (cols - 1)) }));
    }
  }
  function extend(event) {
    if (!drag.current || !(event.buttons & 1) || !event.target.dataset.cell) return;
    select(parseAddress(event.target.dataset.cell), true);
  }

  function changeCells(batch) {
    for (const { sheet, row, col } of batch) {
      const key = sheet + ':' + keyFor(row, col);
      const pending = imageReaders.current.get(key);
      imageReaders.current.delete(key);
      pending?.reader.abort();
    }
    return onChange(batch);
  }

  function clear() {
    if (readOnly) return;
    if (range.size > maxChanges) return setError(tooManyCells);
    const batch = [];
    for (let row = range.top; row <= range.bottom; row++) {
      for (let col = range.left; col <= range.right; col++) {
        const key = keyFor(row, col);
        if (images.has(key) || asText(readValue(data, key, true)) || imageReaders.current.has(sheet + ':' + key)) {
          batch.push({ sheet, row, col, value: '' });
        }
      }
    }
    if (batch.length) changeCells(batch);
  }
  function fillSelection(fill) {
    if (readOnly) return;
    focusGrid();
    if (range.size > maxChanges) return setError(tooManyCells);
    finish();
    setError('');
    const batch = [];
    for (let row = range.top; row <= range.bottom; row++) {
      for (let col = range.left; col <= range.right; col++) batch.push({ sheet, row, col, fill });
    }
    onChange(batch);
  }
  function copy(event) {
    if (event.target === editor.current) return;
    event.preventDefault();
    try {
      let containsImage = false;
      const text = copyRange(range, (row, col) => {
        const key = keyFor(row, col);
        containsImage ||= images.has(key);
        return readValue(data, key);
      });
      if (event.type === 'cut' && containsImage) {
        setError('Вырезание изображений недоступно. Удали изображение клавишей Delete.');
        return;
      }
      event.clipboardData.setData('text/plain', text);
      if (event.type === 'cut') clear();
    } catch (reason) { setError(reason.message); }
  }
  function insertImage(file, target) {
    if (readOnly || !file) return;
    if (!imageTypes.includes(file.type)) return setError('Выбери изображение PNG или JPEG.');
    if (!file.size || file.size > maxSpreadsheetImageBytes) return setError('Изображение должно быть не больше 4 МБ.');
    finish();
    setError('');
    const key = target.sheet + ':' + keyFor(target.row, target.col);
    const reader = new FileReader();
    const previous = imageReaders.current.get(key);
    const done = new Promise(resolve => {
      reader.onloadend = () => {
        try {
          if (imageReaders.current.get(key)?.reader !== reader) return;
          imageReaders.current.delete(key);
          if (typeof reader.result !== 'string' || !imageData.test(reader.result)) {
            setError('Не удалось прочитать изображение.');
          } else {
            onChange([{ ...target, value: '', image: reader.result }]);
          }
        } finally { resolve(); }
      };
    });
    imageReaders.current.set(key, { reader, done });
    previous?.reader.abort();
    reader.readAsDataURL(file);
  }
  function chooseImage() {
    imageTarget.current = { sheet, ...active };
    imageInput.current?.click();
  }
  function receiveImage(event) {
    const file = event.target.files?.[0];
    const target = imageTarget.current ?? { sheet, ...active };
    imageTarget.current = null;
    event.target.value = '';
    if (file) insertImage(file, target);
    focusGrid();
  }
  function paste(event) {
    const picture = Array.from(event.clipboardData.files).find(file => file.type.startsWith('image/'));
    if (picture) {
      event.preventDefault();
      event.stopPropagation();
      insertImage(picture, { sheet, ...active });
      return;
    }
    if (event.target === editor.current || !event.target.closest('.sheet-scroll')) return;
    event.preventDefault();
    event.stopPropagation();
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
      if (changeCells(batch) === false) return;
      select({ row: range.top, col: range.left });
      select({ row: bottom, col: right }, true);
    } catch (reason) { setError(reason.message); }
  }
  function dragPicture(event) {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = readOnly ? 'none' : 'copy';
  }
  function dropPicture(event) {
    const files = Array.from(event.dataTransfer.files);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    if (readOnly) return;
    const cell = parseAddress(event.target.closest('[data-cell]')?.dataset.cell) ?? active;
    select(cell);
    insertImage(files.find(file => file.type.startsWith('image/')) ?? files[0], { sheet, ...cell });
    focusGrid();
  }
  function navigate(event) {
    if (event.target === editor.current || event.nativeEvent.isComposing || event.defaultPrevented) return;
    const { key, shiftKey } = event;
    const mod = event.ctrlKey || event.metaKey;
    if (event.altKey) return;
    if (key === 'Escape' && resize.current) {
      event.preventDefault();
      event.stopPropagation();
      const pointerId = resize.current.pointer;
      finishResize({ pointerId }, true);
      if (scroll.current.hasPointerCapture(pointerId)) scroll.current.releasePointerCapture(pointerId);
      return;
    }
    const handle = event.target.closest(resizeHandle);
    if (handle) {
      const axis = resizeAxis(handle);
      const [shrink, grow] = axis === 'row' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (!readOnly && !mod && (key === shrink || key === grow)) {
        event.preventDefault();
        event.stopPropagation();
        const index = Number(handle.dataset[axis]);
        const original = (axis === 'row' ? rowLayout : columnLayout).height(index);
        const delta = (key === grow ? 1 : -1) * (shiftKey ? 10 : 1);
        applySize(axis, index, original, resizeSize(axis, original + delta));
      }
      return;
    }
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
    <div className="sheet-grid" data-gridlines={!paper} style={{ '--sheet-row': sheetRowHeight + 'px' }}
      onPaste={paste}>
      {fillToolbar && createPortal(
        <FillPalette fill={readFill(data, activeKey)} disabled={readOnly} onApply={fillSelection} />,
        fillToolbar,
      )}
      <div className="sheet-formula">
        <AddressBox range={range} jump={jump} focusGrid={focusGrid} />
        <span aria-hidden="true">ƒx</span>
        <textarea {...inputProps} aria-label="Значение или формула" readOnly={readOnly}
          placeholder={images.has(activeKey) ? imageLabel(address(active)) : readOnly ? 'Только чтение' : 'Значение или формула'}
          onFocus={() => startEdit('formula')} />
        <button type="button" className="icon-btn" aria-label="Вставить изображение в ячейку"
          title="Вставить изображение PNG или JPEG в ячейку" disabled={readOnly} onClick={chooseImage}>
          <ImagePlus size={16} aria-hidden="true" />
        </button>
        <input ref={imageInput} type="file" accept={imageTypes.join(',')} hidden onChange={receiveImage} />
      </div>
      <div ref={scroll} className="sheet-scroll" role="grid" tabIndex={0} aria-label={current.name}
        aria-readonly={Boolean(readOnly)} aria-rowcount={rows} aria-colcount={cols} aria-multiselectable="true"
        data-resizing={resizeGuide?.axis} onKeyDown={navigate} onPointerDown={press} onPointerOver={extend}
        onPointerMove={moveResize} onPointerUp={event => { drag.current = false; finishResize(event); }}
        onLostPointerCapture={event => finishResize(event, true)} onPointerCancel={event => finishResize(event, true)}
        onDoubleClick={event => { if (event.target.dataset.cell) startEdit('cell'); }}
        onCopy={copy} onCut={copy} onDragOver={dragPicture} onDrop={dropPicture}>
        <textarea ref={keys} className="sheet-keys" aria-label={'Ячейка ' + address(active)}
          tabIndex={-1} defaultValue=" " spellCheck={false}
          onChange={event => {
            if (event.nativeEvent.isComposing) return;
            startEdit('cell', event.target.value);
            event.target.value = ' ';
          }} />
        <div className="sheet-surface" style={{ width: gutter + columnLayout.top(cols), height: heading + rowLayout.top(rows) }}>
          <Cells data={data} rowLayout={rowLayout} columnLayout={columnLayout} view={view} rows={rows} cols={cols}
            gutter={gutter} range={range} active={active} readOnly={readOnly} />
          <div className="sheet-range" aria-hidden="true" style={{
            top: heading + rowLayout.top(range.top), left: gutter + columnLayout.top(range.left),
            width: columnLayout.top(range.right + 1) - columnLayout.top(range.left),
            height: rowLayout.top(range.bottom + 1) - rowLayout.top(range.top),
          }} />
          {inline && <textarea ref={editor} {...inputProps} className="sheet-editor" aria-label={'Изменить ' + address(active)}
            style={{ top: heading + rowLayout.top(active.row), left: gutter + columnLayout.top(active.col),
              width: columnLayout.height(active.col), '--sheet-row': rowLayout.height(active.row) + 'px' }} />}
          {resizeGuide && <div className="sheet-resize-guide" data-axis={resizeGuide.axis} aria-hidden="true"
            style={resizeGuide.axis === 'row'
              ? { top: heading + rowLayout.top(resizeGuide.index) + resizeGuide.size }
              : { left: gutter + columnLayout.top(resizeGuide.index) + resizeGuide.size }} />}
        </div>
      </div>
      <div className="sheet-bottom">
        <div className="sheet-tabs" role="tablist" aria-label="Листы книги">
          {sheets.map((item, i) => <button key={i} type="button" role="tab" aria-selected={i === sheet}
            onClick={() => {
              finish();
              setIndex(i);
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
