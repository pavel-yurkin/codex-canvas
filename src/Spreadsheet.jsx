import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Pencil, Table2, X } from 'lucide-react';
import { api } from './board.js';
import { address, cellDisplayStyle, changesCellContent, columnName } from './sheet-grid.js';
import { useSheetPreview } from './spreadsheet-store.js';
import useCardPreview from './useCardPreview.js';
import './spreadsheet.css';

const SpreadsheetTab = lazy(() => import('./SpreadsheetTab.jsx'));
const stopPropagation = event => event.stopPropagation();

export function SpreadsheetPreview({ sheet, index, changes, onOpenCell, accessible = false }) {
  const rows = accessible ? 8 : 5;
  const columns = accessible ? 8 : 4;
  const paper = sheet.showGridLines === false;
  const base = useMemo(() => {
    const grid = Array.from({ length: rows }, () => Array.from({ length: columns }, () => ({ value: '', fill: null })));
    for (const [row, col, value] of sheet.cells) {
      if (row < rows && col < columns) grid[row][col].value = String(value).slice(0, 100);
    }
    for (const [row, col] of sheet.images ?? []) {
      if (row < rows && col < columns) grid[row][col].value = 'Изображение';
    }
    for (const [row, col, fill] of sheet.fills ?? []) {
      if (row < rows && col < columns) grid[row][col].fill = fill;
    }
    for (const [row, col, format] of sheet.formatCells ?? []) {
      if (row < rows && col < columns) grid[row][col].format = sheet.cellFormats?.[format];
    }
    return grid;
  }, [sheet, rows, columns]);
  const grid = base.map(row => row.map(cell => ({ ...cell })));
  for (const edit of changes ?? []) {
    if (edit.sheet !== index || edit.height !== undefined || edit.width !== undefined || edit.row >= rows || edit.col >= columns) continue;
    const cell = grid[edit.row][edit.col];
    if (changesCellContent(edit)) cell.value = edit.image ? 'Изображение' : edit.value.slice(0, 100);
    if (edit.fill !== undefined) cell.fill = edit.fill;
  }
  return <table aria-hidden={!accessible || undefined} aria-label={accessible ? sheet.name : undefined}
    className="spreadsheet-mini" data-editable={Boolean(onOpenCell)} data-gridlines={!paper}>
    <thead><tr>
      {accessible && <td />}
      {Array.from({ length: columns }, (_, index) => <th scope="col" key={index}>{columnName(index)}</th>)}
    </tr></thead>
    <tbody>{grid.map((row, i) => <tr key={i}>
      {accessible && <th scope="row">{i + 1}</th>}
      {row.map(({ value, fill, format }, j) =>
        <td key={j} data-sheet-preview-cell={address({ row: i, col: j })} style={cellDisplayStyle(fill, format, paper)}
          title={accessible && value ? value : undefined}
          onClick={onOpenCell ? event => {
            event.stopPropagation();
            onOpenCell({ sheet: index, row: i, col: j });
          } : undefined}>{value}</td>)}
    </tr>)}</tbody>
  </table>;
}

export function SpreadsheetCard({ Card, data, selected }) {
  const { node, placing, linkStart, openTab, openCanvasSpreadsheet, closeCanvasSpreadsheet,
    editingSpreadsheet, focusSpreadsheet, spreadsheetCell, presentationRevision, spreadsheetRevision } = data;
  const visible = useCardPreview(data, selected);
  const [preview, setPreview] = useState(null);
  const active = useSheetPreview(node.id);
  const book = active?.book;
  useEffect(() => {
    if (!visible || book || editingSpreadsheet) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await api('/spreadsheets/' + node.id + '?preview=1');
        if (active) setPreview(response);
      } catch { if (active) setPreview({ error: true }); }
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  }, [node.id, visible, book, editingSpreadsheet, presentationRevision, spreadsheetRevision]);
  const index = book ? Math.min(active.index, book.sheets.length - 1) : 0;
  const sheet = (book ?? preview)?.sheets?.[index];
  const editLabel = editingSpreadsheet ? 'Свернуть таблицу' : 'Редактировать на канвасе';
  return <Card node={node} selected={selected} linkStart={linkStart} Icon={Table2} className="spreadsheet-card"
    headingAction={(!placing || editingSpreadsheet) && <div className="spreadsheet-card-actions nodrag nopan"
      onDoubleClick={event => event.stopPropagation()}>
      <button type="button" className="icon-btn image-open-button spreadsheet-edit-on-canvas"
        title={editLabel} aria-label={editLabel}
        aria-expanded={editingSpreadsheet} aria-controls={editingSpreadsheet ? 'canvas-sheet-editor' : undefined}
        onClick={event => {
          event.stopPropagation();
          if (editingSpreadsheet) closeCanvasSpreadsheet();
          else openCanvasSpreadsheet(node.id);
        }}>
        {editingSpreadsheet ? <X size={15} aria-hidden="true" /> : <Pencil size={15} aria-hidden="true" />}
      </button>
      <button type="button" className="icon-btn image-open-button" title="Открыть таблицу во вкладке"
        aria-label={editingSpreadsheet ? 'Открыть во вкладке' : 'Открыть таблицу'}
        onClick={event => { event.stopPropagation(); openTab(node.id); }}>
        <ArrowUpRight size={17} aria-hidden="true" />
      </button>
    </div>}>
    {editingSpreadsheet ? (
      <section id="canvas-sheet-editor" className="canvas-sheet-editor nodrag nopan nowheel"
        aria-label="Редактор таблицы на канвасе" onClick={stopPropagation}
        onDoubleClick={stopPropagation} onContextMenu={stopPropagation}
        onDragOver={event => {
          if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        }}
        onDrop={event => {
          if (event.dataTransfer.files.length) event.preventDefault();
        }}>
        <Suspense fallback={<div className="spreadsheet-empty">Открываем таблицу…</div>}>
          <SpreadsheetTab node={node} inline focused={focusSpreadsheet} initialCell={spreadsheetCell} />
        </Suspense>
      </section>
    ) : <>
      <div className="spreadsheet-preview" title="Кликни ячейку, чтобы редактировать таблицу на канвасе">
        {visible && sheet ? <SpreadsheetPreview sheet={sheet} index={index} changes={active?.changes}
          onOpenCell={!placing ? cell => openCanvasSpreadsheet(node.id, cell) : undefined} /> : <>
          <Table2 size={26} />
          {visible && (preview?.error ? 'Открой для проверки файла' : 'Загружаем…')}
        </>}
      </div>
      <div className="spreadsheet-caption"><b>XLSX</b><span>{sheet?.name}</span>
        {active?.changes.length > 0 && <span>Есть правки</span>}
      </div>
    </>}
  </Card>;
}
