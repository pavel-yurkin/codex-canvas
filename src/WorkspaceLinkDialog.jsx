import { useEffect, useRef, useState } from 'react';
import { LayoutDashboard, Link2, Plus, X } from 'lucide-react';
import { workspaceId } from './workspace-api.js';

export default function WorkspaceLinkDialog({ dialog, workspaces, pending, submit, close }) {
  const targets = workspaces.filter(item => item.id !== workspaceId && (item.id !== 'default' || item.id === dialog.targetWorkspaceId));
  const [existing, setExisting] = useState(Boolean(dialog.targetWorkspaceId));
  const [targetId, setTargetId] = useState(dialog.targetWorkspaceId ?? targets[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const target = targets.find(item => item.id === targetId);
  const focus = useRef(null);
  const removing = Boolean(dialog.node);
  useEffect(() => { focus.current?.focus(); }, [existing]);

  function onSubmit(event) {
    event.preventDefault();
    if (pending) return;
    if (removing) submit();
    else if (existing && target) submit({ targetWorkspaceId: target.id });
    else if (!existing && title.trim()) submit({ title: title.trim() });
  }

  return (
    <div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget && !pending) close();
    }}>
      <form className="name-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onSubmit={onSubmit}>
        <div className="dialog-head">
          <span className="dialog-icon"><LayoutDashboard size={20} /></span>
          <button type="button" className="icon-btn" aria-label="Закрыть окно" onClick={close} disabled={pending}><X size={18} /></button>
        </div>
        {removing ? <>
          <h2 id="dialog-title">Убрать ссылку на «{dialog.node.title}»?</h2>
          <p>С этой доски исчезнет только карточка. Сама доска, её чаты и файлы сохранятся.</p>
        </> : <>
          <h2 id="dialog-title">Ссылка на доску</h2>
          <div className="workspace-link-choice">
            <button type="button" aria-pressed={!existing} disabled={pending} onClick={() => setExisting(false)}>
              <Plus size={15} /> Новая доска
            </button>
            <button type="button" aria-pressed={existing} disabled={pending || !targets.length} onClick={() => setExisting(true)}>
              <Link2 size={15} /> Существующая
            </button>
          </div>
          {existing ? <>
            <label htmlFor="link-target">Выбери доску</label>
            <select ref={focus} id="link-target" disabled={pending} value={targetId} onChange={event => setTargetId(event.target.value)}>
              {targets.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
            <p>{target?.root}</p>
          </> : <>
            <label htmlFor="link-title">Название вложенной доски</label>
            <input ref={focus} id="link-title" maxLength={100} required readOnly={pending}
              value={title} onChange={event => setTitle(event.target.value)} placeholder="Например, Разбор Android" />
            <p>Здесь останется ссылка. Откроется новая доска со своей папкой для чатов и файлов.</p>
          </>}
        </>}
        {dialog.error && <div className="dialog-error" role="alert">{dialog.error}</div>}
        <div className="dialog-actions">
          <button ref={removing ? focus : null} type="button" className="button outline" onClick={close} disabled={pending}>Отмена</button>
          <button type="submit" className="button primary"
            disabled={pending || (!removing && (existing ? !target : !title.trim()))}>
            {pending ? 'Сохранение…' : removing ? 'Убрать ссылку' : existing ? 'Добавить ссылку' : 'Создать и открыть'}
          </button>
        </div>
      </form>
    </div>
  );
}
