import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, File, FileText, Folder, Image, Link2, MessageSquare, Plus, Search, StickyNote, Unlink, X } from 'lucide-react';
import ChatImage, { canvasImagePath } from './ChatImage.jsx';
import { maxSources } from './chat-sources.js';
import './chat-context.css';

const icons = { frame: Folder, folder: Folder, file: File, chat: MessageSquare, markdown: FileText, sticky: StickyNote, image: Image };

function ContextPicker({ data, sources, close }) {
  const dialog = useRef(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(new Set());
  const { node, availableSources, attachSources } = data;
  const candidates = useMemo(() => {
    const linked = new Set(sources.map(item => item.id));
    return availableSources(node.id).filter(item => !linked.has(item.id));
  }, [node.id, availableSources, sources]);
  const term = query.trim().toLowerCase();
  const matches = term ? candidates.filter(item => (item.title + ' ' + (item.path ?? '')).toLowerCase().includes(term)) : candidates;
  const remaining = maxSources - sources.length;
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    element.querySelector('input').focus();
    return () => element.close();
  }, []);
  return createPortal(
    <dialog className="source-dialog" ref={dialog} onCancel={close} aria-label="Добавить контекст"
      onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <header><Link2 size={18} /><h2>Добавить контекст</h2>
        <button className="icon-btn" type="button" aria-label="Закрыть" onClick={close}><X size={17} /></button>
      </header>
      <p>Выбери карточки для чата «{node.title}». При отправке Codex получит актуальное содержимое. В Markdown появится ссылка на чат.</p>
      <label className="source-search"><Search size={16} /><input type="search" aria-label="Поиск источников"
        placeholder="Имя или путь" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="source-list">
        {matches.slice(0, 100).map(item => {
          const Icon = icons[item.kind] ?? File;
          const checked = selected.has(item.id);
          return <button key={item.id} type="button" role="checkbox" aria-checked={checked} title={item.path || item.title}
            disabled={!checked && selected.size >= remaining} onClick={() => {
              const next = new Set(selected);
              if (checked) next.delete(item.id);
              else next.add(item.id);
              setSelected(next);
            }}>
            <Icon size={16} /><span>{item.title}<small>{item.path || 'Чат Codex'}</small></span>
            <span className="source-check">{checked && <Check size={13} />}</span>
          </button>;
        })}
        {!matches.length && <p>{term ? 'Ничего не найдено' : 'Нет доступных карточек. Добавь файлы на канвас.'}</p>}
        {matches.length > 100 && <p>Показаны первые 100 карточек. Уточни поиск.</p>}
      </div>
      <footer>
        <span>Выбрано {selected.size} из {Math.max(0, remaining)}</span>
        <button type="button" className="button outline" onClick={close}>Отмена</button>
        <button type="button" className="button primary" disabled={!selected.size}
          onClick={() => { attachSources(node.id, [...selected]); close(); }}>Связать</button>
      </footer>
    </dialog>, document.body);
}

export default function ChatContext({ data }) {
  const { node, contextSources: sources = [], openSource, detachSource } = data;
  const [adding, setAdding] = useState(false);
  const add = !node.hidden && <button className="context-add" type="button" aria-label="Добавить контекст"
    title="Добавить контекст" onClick={() => setAdding(true)}><Plus size={14} />{!sources.length && 'Добавить контекст'}</button>;
  if (node.hidden && !sources.length) return null;
  return (
    <div className="chat-context nodrag nopan">
      {sources.length > 0 && <details>
        <summary title="Codex получает содержимое при первом сообщении после подключения. Дальше отправляются только новые и изменённые источники.">
          <Link2 size={14} aria-hidden="true" /><strong>Контекст · {sources.length}</strong>
          <span>{sources.map(source => source.title).join(', ')}</span>
        </summary>
        <ul className="nowheel">
          {sources.map(source => {
            const Icon = source.archived ? FileText : icons[source.kind] ?? File;
            return (
              <li key={source.id} title={source.path}>
                {source.kind === 'image'
                  ? <ChatImage src={canvasImagePath('nodes', source.id)} alt={source.title} />
                  : <Icon size={14} aria-hidden="true" />}
                <button className="context-source" type="button" onClick={() => openSource(source.id)}>{source.title}</button>
                <button className="icon-btn" type="button" title="Отключить источник" aria-label={'Отключить источник «' + source.title + '»'}
                  onClick={() => detachSource(node.id, source.id)}><Unlink size={14} /></button>
              </li>
            );
          })}
        </ul>
        {sources.length > maxSources && <p>В контекст войдут первые {maxSources} карточек.</p>}
      </details>}
      {add}
      {adding && <ContextPicker data={data} sources={sources} close={() => setAdding(false)} />}
    </div>
  );
}
