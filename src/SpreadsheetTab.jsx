import { useCallback, useEffect, useRef, useState } from 'react';
import { LocateFixed, Redo2, RefreshCw, Save, Table2, Undo2 } from 'lucide-react';
import { isWindows } from './platform.js';
import { useSpreadsheet } from './spreadsheet-store.js';
import SheetGrid from './SheetGrid.jsx';

export default function SpreadsheetTab({ node, focused, onLocate, inline = false, initialCell }) {
  const [doc, state] = useSpreadsheet(node.id);
  const { book, loading, saving, error, index, changes, past, future } = state;
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const dialog = useRef(null);
  const busy = loading || saving;
  const dirty = Boolean(changes.length);
  const setSheet = useCallback(index => {
    if (doc.state.index !== index) doc.update({ index });
  }, [doc]);
  useEffect(() => { if (!doc.state.initialized) doc.load(); }, [doc]);
  useEffect(() => {
    if (!confirm) return;
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, [confirm]);
  useEffect(() => {
    if (!focused) return;
    function keys(event) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || event.defaultPrevented ||
          document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const code = event.code || ('Key' + event.key.toUpperCase());
      if (code === 'KeyS' && !event.shiftKey) {
        event.preventDefault();
        doc.save();
      } else if (code === 'KeyZ' && !event.target.closest?.('input, textarea:not(.sheet-keys)')) {
        event.preventDefault();
        doc.history(event.shiftKey);
      }
    }
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  }, [doc, focused]);

  function refresh() {
    doc.commit();
    if (doc.state.changes.length) setConfirm(true);
    else doc.load();
  }
  return <section className={`spreadsheet-tab${inline ? ' spreadsheet-tab-on-card' : ''}`} aria-label={node.title}>
    <header className="spreadsheet-actions">
      {!inline && <>
        <Table2 size={17} aria-hidden="true" />
        <strong title={node.path}>{node.title}</strong>
        <button type="button" className="icon-btn" title="На канвас" aria-label="На канвас" onClick={onLocate}>
          <LocateFixed size={16} />
        </button>
      </>}
      <button type="button" className="icon-btn" title="Обновить таблицу" aria-label="Обновить таблицу" disabled={busy} onClick={refresh}>
        <RefreshCw size={15} />
      </button>
      {book && <>
        <button className="icon-btn" title={isWindows ? 'Отменить правку (Ctrl+Z)' : 'Отменить правку (⌘Z)'} aria-label="Отменить правку"
          disabled={busy || (!past.length && !editing)} onClick={() => doc.history(false)}><Undo2 size={16} /></button>
        <button className="icon-btn" title={isWindows ? 'Повторить правку (Ctrl+Shift+Z)' : 'Повторить правку (⇧⌘Z)'} aria-label="Повторить правку"
          disabled={busy || !future.length} onClick={() => doc.history(true)}><Redo2 size={16} /></button>
        <button className="button primary" disabled={busy || (!dirty && !editing)} aria-label="Сохранить XLSX"
          title={isWindows ? 'Сохранить XLSX (Ctrl+S)' : 'Сохранить XLSX (⌘S)'} onClick={doc.save}>
          <Save size={14} /><span>{saving ? 'Сохраняем…' : 'Сохранить XLSX'}</span>
        </button>
      </>}
    </header>
    {error && <div role="alert" className="spreadsheet-error">{error}</div>}
    {book ? <>
      {!inline && <div className="spreadsheet-hint" role="status">
        {loading ? 'Обновляем…' : <>
          {dirty && <>Изменено ячеек · {changes.length} · </>}
          XLSX · Поддерживаемые формулы пересчитываются сразу.
        </>}
      </div>}
      <SheetGrid ref={doc.registerGrid} viewId={node.id} sheets={book.sheets} changes={changes} onChange={doc.edit}
        onEditingChange={setEditing} readOnly={busy}
        initialSheet={index} initialCell={initialCell} onSheetChange={setSheet} focused={focused} />
    </> : <div className="spreadsheet-empty">
      <Table2 size={33} />
      {loading ? 'Открываем таблицу…' : 'Не удалось открыть таблицу.'}
    </div>}
    {confirm && <dialog ref={dialog} className="name-dialog sheet-dialog" onCancel={() => setConfirm(false)}>
      <h2>Сбросить правки?</h2>
      <p>Таблица загрузится заново. Несохранённые изменения пропадут.</p>
      <div className="dialog-actions">
        <button className="button outline" onClick={() => setConfirm(false)}>Отмена</button>
        <button className="button danger" onClick={() => { setConfirm(false); doc.load({ discard: true }); }}>Сбросить и обновить</button>
      </div>
    </dialog>}
  </section>;
}
