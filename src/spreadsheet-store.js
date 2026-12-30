import { useSyncExternalStore } from 'react';
import { api } from './board.js';
import { workspaceId } from './workspace-api.js';
import { readViewState } from './view-state.js';
import { keyFor, maxChanges, maxCols, maxRows } from './sheet-grid.js';
import { maxSpreadsheetSaveBytes } from './spreadsheets.js';

// Inactive tabs are unmounted by WorkspaceView. Keep a single edit history per
// open book so that moving or splitting a tab never loses the current edit.
const documents = new Map();
const listeners = new Set();
const subscribe = callback => { listeners.add(callback); return () => listeners.delete(callback); };
let revision = 0;
const snapshot = () => revision;
export function useSpreadsheetStatus() {
  useSyncExternalStore(subscribe, snapshot);
}
function changed() {
  revision++;
  for (const listener of listeners) listener();
}

const clean = { changes: [], past: [], future: [], error: '', saving: false, loading: false };
const keyOf = edit => edit.sheet * maxRows * maxCols + keyFor(edit.row, edit.col);
const oversizedSave = body => new Blob([JSON.stringify(body)]).size > maxSpreadsheetSaveBytes;
function isDirty(state) {
  return Boolean(state?.changes.length || state?.saving);
}
export function sheetDirty(id) {
  return isDirty(documents.get(id)?.state);
}
export function sheetSaving(id) {
  return Boolean(documents.get(id)?.state.saving);
}
export function checkSheets(ids = documents.keys()) {
  // An earlier dirty tab must not prevent the focused editor from committing
  // its last keystrokes to the session before a reload.
  let dirty = false;
  for (const id of ids) {
    const doc = documents.get(id);
    doc?.commit();
    if (sheetDirty(id) || doc?.hasPendingImages()) dirty = true;
  }
  if (dirty) throw new Error('В таблице есть правки. Сохрани их или отмени перед закрытием.');
}
export function releaseSheets(openIds) {
  for (const [id, doc] of documents) {
    if (!openIds.has(id) && !isDirty(doc.state)) {
      documents.delete(id);
      changed();
    }
  }
}

export function refreshOpenSheets(ids) {
  for (const id of ids) documents.get(id)?.refresh();
}

function createDocument(id) {
  const events = new Set();
  const grids = new Set();
  const path = '/spreadsheets/' + id;
  const key = 'orbiwise:sheet:' + workspaceId + ':' + id;
  let draftTimer;
  let pendingRefresh = false;
  function flushRefresh() {
    if (!pendingRefresh) return;
    pendingRefresh = false;
    if (documents.get(id) === doc) doc.refresh();
  }
  function writeDraft() {
    clearTimeout(draftTimer);
    draftTimer = undefined;
    const { book, changes } = doc.state;
    try {
      if (changes.length) sessionStorage.setItem(key, JSON.stringify({ version: book.version, changes }));
      else sessionStorage.removeItem(key);
    } catch { /* The in-memory draft and navigation guard are still active. */ }
  }
  const doc = {
    state: { ...clean, book: null, index: 0, initialized: false },
    subscribe(callback) { events.add(callback); return () => events.delete(callback); },
    snapshot: () => doc.state,
    registerGrid(grid) {
      grids.add(grid);
      return () => { grids.delete(grid); };
    },
    commit() {
      for (const grid of grids) grid.commit();
    },
    hasPendingImages() {
      return Array.from(grids).some(grid => grid.hasPendingImages());
    },
    flushDraft() { if (draftTimer !== undefined) writeDraft(); },
    update(next) {
      const prev = doc.state;
      const state = doc.state = { ...prev, ...next };
      if (state.changes !== prev.changes) {
        // Avoid re-serializing thousands of cells for every edit in a burst.
        // The first paste, undo to clean and successful saves persist immediately.
        if (state.changes.length > 100 && prev.changes.length) {
          if (draftTimer === undefined) draftTimer = setTimeout(writeDraft, 150);
        } else writeDraft();
      }
      for (const listener of events) listener();
      if (isDirty(prev) !== isDirty(state) || prev.saving !== state.saving || prev.book !== state.book) changed();
    },
    refresh() {
      const { book, loading, saving } = doc.state;
      if (loading || saving) {
        pendingRefresh = true;
        return;
      }
      if (!book || isDirty(doc.state) || doc.hasPendingImages()) return;
      doc.commit();
      doc.load({ skipUnchanged: true });
    },
    async load({ discard = false, skipUnchanged = false } = {}) {
      const prev = doc.state;
      if (prev.loading || prev.saving || (isDirty(prev) && !discard)) return;
      doc.update({ initialized: true, loading: true, error: '' });
      try {
        const book = await api(path);
        if (skipUnchanged && prev.book?.version === book.version) {
          doc.update({ loading: false, error: prev.error });
          return;
        }
        const saved = prev.book ? prev.index : readViewState('cell', id)?.sheet;
        const index = Number.isInteger(saved) && saved >= 0 && saved < book.sheets.length ? saved : 0;
        let draft;
        if (!prev.book && !discard) {
          try { draft = JSON.parse(sessionStorage.getItem(key)); } catch { /* No draft. */ }
        }
        if (draft?.changes?.length && draft.version !== book.version) {
          // A recovered draft must never overwrite a newer copy on disk.
          book.version = draft.version;
          doc.update({ ...clean, book, index, changes: draft.changes, past: [[]],
            error: 'Файл изменился. Восстановлены правки поверх новой версии. Скопируй их и обнови таблицу.' });
        } else {
          doc.update({ ...clean, book, index, changes: draft?.changes ?? [], past: draft?.changes?.length ? [[]] : [] });
        }
      } catch (error) {
        doc.update({ loading: false, error: error.message });
      } finally {
        flushRefresh();
      }
    },
    edit(edits) {
      const { book, changes, past, saving, loading } = doc.state;
      if (!book || saving || loading || !edits.length) return false;
      const next = new Map();
      for (const edit of changes) next.set(keyOf(edit), edit);
      for (const edit of edits) next.set(keyOf(edit), edit);
      if (next.size > maxChanges) {
        doc.update({ error: 'Сохрани текущие правки. За раз можно изменить до 5000 ячеек.' });
        return false;
      }
      const updated = [...next.values()];
      if (edits.some(edit => edit.image) && oversizedSave({ version: book.version, changes: updated })) {
        doc.update({ error: 'Сохрани таблицу перед добавлением следующих изображений.' });
        return false;
      }
      doc.update({ changes: updated, past: [...past.slice(-39), changes], future: [], error: '' });
      return true;
    },
    history(redo) {
      doc.commit();
      const { changes, past, future, saving, loading } = doc.state;
      if (saving || loading) return;
      if (redo && future.length) doc.update({ changes: future.at(-1), future: future.slice(0, -1), past: [...past, changes] });
      if (!redo && past.length) doc.update({ changes: past.at(-1), past: past.slice(0, -1), future: [...future, changes] });
    },
    async save() {
      doc.commit();
      const pending = Array.from(grids).filter(grid => grid.hasPendingImages());
      if (pending.length) await Promise.all(pending.map(grid => grid.waitForImages()));
      const { book, changes, loading, saving } = doc.state;
      if (!changes.length || saving || loading || !book) return;
      const body = { version: book.version, changes };
      if (oversizedSave(body)) {
        doc.update({ error: 'Правки превышают 8 МБ. Уменьши их объём и сохрани таблицу.' });
        return;
      }
      doc.update({ saving: true, error: '' });
      try {
        const updated = await api(path, 'PUT', body);
        doc.update({ ...clean, book: updated });
      } catch (error) {
        doc.update({ saving: false, error: error.message });
      } finally {
        flushRefresh();
      }
    },
  };
  return doc;
}

export function useSpreadsheet(id) {
  if (!documents.has(id)) documents.set(id, createDocument(id));
  const doc = documents.get(id);
  return [doc, useSyncExternalStore(doc.subscribe, doc.snapshot)];
}

// Reuse unsaved edits from the open tab for the canvas preview.
export function useSheetPreview(id) {
  useSpreadsheetStatus();
  const doc = documents.get(id);
  return useSyncExternalStore(doc?.subscribe ?? subscribe, doc?.snapshot ?? empty);
}
const empty = () => null;

if (typeof window !== 'undefined') {
  function flushDrafts() {
    for (const doc of documents.values()) doc.flushDraft();
  }
  window.addEventListener('pagehide', flushDrafts);
  document.addEventListener('visibilitychange', flushDrafts);
  window.addEventListener('beforeunload', event => {
    try { checkSheets(); } catch {
      event.preventDefault();
      event.returnValue = true;
    }
    flushDrafts();
  });
}
