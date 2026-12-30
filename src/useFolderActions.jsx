import { useCallback, useId, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { hasNativeFolderPicker as nativePicker, isWindows } from './platform.js';
import { workspaceCatalog } from './workspace-api.js';
import './workspace-switcher.css';

const titles = { folder: 'Открыть папку', create: 'Новая папка', analytics: 'Пример аналитики' };
const pathExample = isWindows ? 'C:\\Users\\…\\Проект' : '/Users/…/Проект';

// The start screen and the folder menu share the picker, path fallback and create form.
export function useFolderActions({ onCreate, onOpenFolder, onDone }) {
  const [mode, setMode] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const pending = useRef(false);
  const folderRequest = useRef(null);
  const nameInput = useRef(null);
  const nameId = useId();
  const errorId = useId();
  const folderForm = mode === 'folder';

  const showForm = useCallback(next => {
    if (pending.current) {
      if (next !== 'folder' || !folderRequest.current) return;
      folderRequest.current.abort();
    }
    setName(next === 'analytics' ? 'Аналитика оплат' : '');
    setError('');
    setMode(next);
  }, []);

  async function perform(action, fallback, errorMode) {
    if (pending.current) return;
    pending.current = true;
    setCreating(true);
    setError('');
    try {
      await action();
      pending.current = false;
      showForm(null);
      onDone?.();
    } catch (problem) {
      if (problem?.name === 'AbortError') return;
      if (errorMode) setMode(errorMode);
      setError(problem instanceof Error ? problem.message : fallback);
      nameInput.current?.focus({ preventScroll: true });
    } finally {
      pending.current = false;
      setCreating(false);
    }
  }

  function chooseFolder() {
    if (!nativePicker) return showForm('folder');
    perform(async () => {
      const request = new AbortController();
      folderRequest.current = request;
      let path;
      try {
        ({ path } = await workspaceCatalog({}, '/choose-folder', 'POST', request.signal));
      } finally {
        folderRequest.current = null;
      }
      if (!path) return;
      setName(path);
      await onOpenFolder(path);
    }, 'Не удалось выбрать папку.', 'folder');
  }

  function submit(event) {
    event.preventDefault();
    if (!name.trim()) return;
    if (folderForm) perform(() => onOpenFolder(name.trim()), 'Не удалось открыть папку.');
    else perform(() => onCreate(name.trim(), mode === 'analytics' ? 'analytics' : undefined), 'Не удалось создать папку.');
  }

  const form = mode && (
    <form className="workspace-switcher-form" onSubmit={submit} aria-busy={creating}>
      {mode === 'analytics' && <p>На доске появятся три чата с графиками и макетом, образец отчёта и вложенная доска с разбором Android. Запросы ты отправляешь сам.</p>}
      <label htmlFor={nameId}>{folderForm ? 'Путь к папке' : 'Название папки'}</label>
      <input ref={nameInput} id={nameId} autoFocus value={name} onChange={event => {
        setName(event.target.value);
        setError('');
      }} placeholder={folderForm ? pathExample : 'Например, Работа'} autoComplete="off" required readOnly={creating}
        aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
      {folderForm && nativePicker && (
        <button type="button" className="button outline" disabled={creating} onClick={chooseFolder}>
          <FolderOpen size={15} aria-hidden="true" /> Выбрать папку…
        </button>
      )}
      {error && <p className="workspace-switcher-error" role="alert" id={errorId}>{error}</p>}
      <div className="workspace-switcher-form-actions">
        <button type="button" className="button outline" onClick={() => showForm(null)} disabled={creating}>Отмена</button>
        <button type="submit" className="button primary" disabled={!name.trim() || creating}>
          {folderForm ? 'Открыть' : 'Создать'}
        </button>
      </div>
    </form>
  );

  return { showForm, form, title: titles[mode], chooseFolder, nativePicker, pending, creating };
}
