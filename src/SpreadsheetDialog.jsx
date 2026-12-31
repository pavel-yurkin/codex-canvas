import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const modes = ['Новая XLSX', 'Открыть файл'];
export default function SpreadsheetDialog({ pending, submit, close }) {
  const ref = useRef(null);
  const [mode, setMode] = useState(0);
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const name = 'Новая таблица';
  useLayoutEffect(() => {
    const modal = ref.current;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    ref.current.querySelector('input')?.focus();
  }, [mode]);
  async function create(event) {
    event.preventDefault();
    if (pending) return;
    setError('');
    try {
      await submit(mode === 1 ? { file } : { title: title.trim() || name });
    } catch (e) { setError(e.message); }
  }
  return <dialog ref={ref} className="name-dialog sheet-dialog" aria-label="Таблица"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!pending) close(); }}>
    <form onSubmit={create}>
      <div className="dialog-head">
        <h2>Таблица</h2>
        <button type="button" className="icon-btn" aria-label="Закрыть окно" disabled={pending} onClick={close}><X size={18} /></button>
      </div>
      <div className="workspace-link-choice">{modes.map((label, i) => <button key={i} type="button" disabled={pending}
        aria-pressed={i === mode} onClick={() => { setError(''); if (i !== mode) setFile(null); setMode(i); }}>{label}</button>)}</div>
      {mode === 1 ? <>
        <label htmlFor="sheet-upload">Файл XLSX</label>
        <input id="sheet-upload" type="file" accept=".xlsx" required disabled={pending}
          onChange={event => setFile(event.target.files[0])} />
        <p>В папке доски появится копия. Файл можно также перетащить прямо на канвас.</p>
      </> : <>
        <label htmlFor="sheet-name">Название таблицы</label>
        <input type="text" id="sheet-name" aria-label="Название таблицы" maxLength={100} disabled={pending}
          value={title} onChange={event => setTitle(event.target.value)} placeholder={name} />
        <p>Создадим файл .xlsx в папке доски и добавим карточку на канвас.</p>
      </>}
      {error && <div role="alert" className="dialog-error">{error}</div>}
      <div className="dialog-actions">
        <button type="button" className="button outline" disabled={pending} onClick={close}>Отмена</button>
        <button type="submit" className="button primary" disabled={pending || (mode === 1 && !file)}>
          {mode === 1 ? (pending ? 'Импортируем…' : 'Импортировать') : (pending ? 'Создаём…' : 'Создать')}
        </button>
      </div>
    </form>
  </dialog>;
}
