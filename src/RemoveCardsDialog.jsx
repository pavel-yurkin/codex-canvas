import { useLayoutEffect, useRef } from 'react';
import { EyeOff, Trash2, X } from 'lucide-react';
import { canTrashFile } from './canvas-removal.js';
import './remove-cards.css';

export default function RemoveCardsDialog({ dialog, pending, edges, choose, submit, close }) {
  const ref = useRef(null);
  const { items, node, trash, error } = dialog;
  const ids = new Set(items.map(item => item.id));
  const connections = edges.filter(edge => ids.has(edge.source) || ids.has(edge.target)).length;
  const hasChoice = canTrashFile(node) && !node.hidden;
  const hideHint = 'Файлы и чаты останутся в папке. Карточки можно вернуть через «Содержимое папки».';

  useLayoutEffect(() => {
    const element = ref.current;
    element.showModal();
    element.querySelector('input:checked, button[type="submit"]')?.focus();
    return () => element.close();
  }, []);

  return (
    <dialog ref={ref} className="name-dialog remove-cards" aria-labelledby="remove-title"
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); if (!pending) close(); }}
      onClick={event => { if (event.target === event.currentTarget && !pending) close(); }}>
      <form onSubmit={event => { event.preventDefault(); if (!pending) submit(); }}>
        <div className="dialog-head">
          <h2 id="remove-title">{hasChoice ? 'Что сделать с файлом?' : trash ? 'Удалить файл?' : 'Убрать с канваса?'}</h2>
          <button type="button" className="icon-btn" aria-label="Закрыть окно" disabled={pending} onClick={close}>
            <X size={18} />
          </button>
        </div>
        <ul className="remove-items" aria-label="Выбранные карточки">
          {items.map(item => <li key={item.id}>{item.kind === 'chat' ? item.title : item.path ?? item.title}</li>)}
        </ul>
        {hasChoice ? (
          <fieldset disabled={pending} aria-label="Действие с файлом">
            <label>
              <input type="radio" name="action" checked={!trash} onChange={() => choose(false)} />
              <span>Убрать с канваса<small>Файл останется в папке. Вернуть карточку можно через «Содержимое папки».</small></span>
              <EyeOff size={17} aria-hidden="true" />
            </label>
            <label className="trash-choice">
              <input type="radio" name="action" checked={trash} onChange={() => choose(true)} />
              <span>Удалить файл<small>Файл из рабочей папки переместится в Корзину macOS.</small></span>
              <Trash2 size={17} aria-hidden="true" />
            </label>
          </fieldset>
        ) : <p>{trash ? 'Файл из рабочей папки переместится в Корзину macOS.'
          : node?.kind === 'chat' ? 'Переписка сохранится. Вернуть карточку можно через «Содержимое папки».'
          : hideHint}</p>}
        {connections > 0 && <p className="remove-warning">Связи на канвасе будут удалены ({connections}). Вернуть их автоматически не получится.</p>}
        {error && <div className="dialog-error" role="alert">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="button outline" onClick={close} disabled={pending}>Отмена</button>
          <button type="submit" className={trash ? 'button danger' : 'button primary'} disabled={pending}>
            {trash ? pending ? 'Перемещаем…' : 'В Корзину' : pending ? 'Убираем…' : 'Убрать с канваса'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
