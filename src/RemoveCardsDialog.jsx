import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { removalPaths } from './canvas-removal.js';
import { recycleBin } from './platform.js';
import './remove-cards.css';

export default function RemoveCardsDialog({ dialog, pending, edges, submit, close }) {
  const ref = useRef(null);
  const { items, deleting, label, error } = dialog;
  const ids = new Set(items.map(item => item.id));
  const connections = edges.filter(edge => ids.has(edge.source) || ids.has(edge.target)).length;
  const chats = items.filter(item => item.kind === 'chat');
  const trash = deleting && items.some(item => item.path || item.artifactPath
    || item.chatAttachments?.some(attachment => attachment.images?.length));

  useLayoutEffect(() => {
    const element = ref.current;
    element.showModal();
    element.querySelector('button[type="submit"]')?.focus();
    return () => element.close();
  }, []);

  return (
    <dialog ref={ref} className="name-dialog remove-cards" aria-labelledby="remove-title"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); if (!pending) close(); }}
      onClick={event => { if (event.target === event.currentTarget && !pending) close(); }}>
      <form onSubmit={event => { event.preventDefault(); if (!pending) submit(); }}>
        <div className="dialog-head">
          <h2 id="remove-title">{label}?</h2>
          <button type="button" className="icon-btn" aria-label="Закрыть окно" disabled={pending} onClick={close}>
            <X size={18} />
          </button>
        </div>
        <ul className="remove-items" aria-label="Выбранные карточки">
          {items.map(item => <li key={item.id}>{item.kind === 'chat' ? <>
            Чат · {item.title}
            {deleting && removalPaths(item).map(path => <span key={path}>{path}</span>)}
            {deleting && !item.path && !item.artifactPath && <span>Без связанного Markdown-файла</span>}
          </> : item.kind === 'link' ? <>Ссылка · {item.title}<span>{item.url}</span></> : item.path ?? item.title}</li>)}
        </ul>
        {trash && <p>{chats.length
          ? `Указанные файлы и локальные вложения чатов переместятся в ${recycleBin}.`
          : `Выбранные файлы переместятся из папки в ${recycleBin}.`} Это затронет все связанные доски.</p>}
        {deleting && chats.some(item => item.threadId) && <p>История в Codex сохранится. Orbiwise не будет возвращать эти чаты при обновлении папки.</p>}
        {!deleting && <p>Файлы и переписка сохранятся. Вернуть карточки можно через «Содержимое папки».</p>}
        {connections > 0 && <p className="remove-warning">Связи на канвасе ({connections}) будут удалены без возможности восстановления.</p>}
        {error && <div className="dialog-error" role="alert">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="button outline" onClick={close} disabled={pending}>Отмена</button>
          <button type="submit" className={deleting ? 'button danger' : 'button primary'} disabled={pending}>
            {pending ? deleting ? 'Удаляем…' : 'Скрываем…' : trash ? 'В Корзину' : label}
          </button>
        </div>
      </form>
    </dialog>
  );
}
