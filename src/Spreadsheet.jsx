import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Table2 } from 'lucide-react';
import { api } from './board.js';
import { useSheetPreview } from './spreadsheet-store.js';
import useCardPreview from './useCardPreview.js';
import './spreadsheet.css';

function Preview({ sheet, index, changes }) {
  const base = useMemo(() => {
    const grid = Array.from({ length: 5 }, () => Array(4).fill(''));
    for (const [row, col, value] of sheet.cells) {
      if (row < grid.length && col < 4) grid[row][col] = String(value).slice(0, 100);
    }
    return grid;
  }, [sheet]);
  const values = base.map(row => [...row]);
  for (const edit of changes ?? []) {
    if (edit.sheet === index && edit.row < values.length && edit.col < 4) {
      values[edit.row][edit.col] = edit.value.slice(0, 100);
    }
  }
  return <table aria-hidden="true" className="spreadsheet-mini">
    <thead><tr>{['A', 'B', 'C', 'D'].map(name => <th key={name}>{name}</th>)}</tr></thead>
    <tbody>{values.map((row, i) => <tr key={i}>{row.map((value, j) => <td key={j}>{value}</td>)}</tr>)}</tbody>
  </table>;
}

export function SpreadsheetCard({ Card, data, selected }) {
  const { node, placing, linkStart, openTab, presentationRevision } = data;
  const visible = useCardPreview(data, selected);
  const [preview, setPreview] = useState(null);
  const active = useSheetPreview(node.id);
  const book = active?.book;
  useEffect(() => {
    if (!visible || book) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await api('/spreadsheets/' + node.id + '?preview=1');
        if (active) setPreview(response);
      } catch { if (active) setPreview({ error: true }); }
    }, 140);
    return () => { active = false; clearTimeout(timer); };
  }, [node.id, visible, book, presentationRevision]);
  const index = book ? Math.min(active.index, book.sheets.length - 1) : 0;
  const sheet = (book ?? preview)?.sheets?.[index];
  return <Card node={node} selected={selected} linkStart={linkStart} Icon={Table2} className="spreadsheet-card"
    headingAction={!placing && <button className="icon-btn image-open-button nodrag nopan" title="Открыть таблицу"
      aria-label="Открыть таблицу" onClick={event => { event.stopPropagation(); openTab(node.id); }}>
      <ArrowUpRight size={17} />
    </button>}>
    <div className="spreadsheet-preview" title="Двойной щелчок открывает таблицу">
      {visible && sheet ? <Preview sheet={sheet} index={index} changes={active?.changes} /> : <>
        <Table2 size={26} />
        {visible && (preview?.error ? 'Открой для проверки файла' : 'Загружаем…')}
      </>}
    </div>
    <div className="spreadsheet-caption"><b>XLSX</b><span>{sheet?.name}</span>
      {active?.changes.length > 0 && <span>Есть правки</span>}
    </div>
  </Card>;
}
