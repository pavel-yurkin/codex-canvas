import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, MessageSquarePlus, Pin, Plus, RotateCcw, Settings, X } from 'lucide-react';
import { currentModel } from './chat-run-options.js';
import { effortName, modelName } from './RunOptions.jsx';
import { cleanShortcut, defaultChatShortcuts, shortcutChat, shortcutTitle } from './chat-shortcuts.js';
import { isWindows } from './platform.js';
import './chat-shortcuts.css';

const settingsLabel = 'Настройки быстрых чатов';
const shortcutPrefix = isWindows ? 'Ctrl+' : '⌘';
const ariaShortcutPrefix = isWindows ? 'Control+' : 'Meta+';
const settingsShortcut = isWindows ? 'Ctrl+Shift+,' : '⌘,';
const ariaSettingsShortcut = isWindows ? 'Control+Shift+,' : 'Meta+,';

export function ChatShortcuts({ slots, nodes, onLaunch, active, busy, disabled }) {
  return (
    <nav className="chat-shortcuts" aria-label="Быстрые чаты" data-windows-shortcuts={isWindows || undefined}>
      {slots.map((slot, index) => {
        const chat = shortcutChat(slot, nodes);
        const empty = !chat && !slot.model;
        const key = shortcutPrefix + (index + 1);
        const label = chat?.title ?? (empty ? 'Назначить' : shortcutTitle(slot));
        const hint = chat ? 'Открыть чат' : empty ? 'Назначить чат' : slot.action === 'pin'
          ? 'Поставить чат на канвас и привязать' : 'Поставить новый чат на канвас';
        const Icon = chat ? MessageSquare : empty ? Plus : slot.action === 'pin' ? Pin : MessageSquarePlus;
        return (
          <button key={key} type="button" className="chat-shortcut" data-chat-slot={index + 1}
            data-empty={empty} aria-busy={busy === index} aria-pressed={slot.model ? active === index : undefined}
            disabled={disabled || busy !== null}
            title={key + ' · ' + hint + (empty ? '' : ' · ' + label) + '\nПравая кнопка мыши — настроить'}
            aria-label={key + ' · ' + (empty ? hint : label)} aria-keyshortcuts={ariaShortcutPrefix + (index + 1)}
            onClick={() => onLaunch(index)} onContextMenu={event => {
              event.preventDefault();
              onLaunch(index, true);
            }}>
            <span><Icon size={13} aria-hidden="true" /><kbd>{key}</kbd></span>
            <strong>{label}</strong>
          </button>
        );
      })}
      <button type="button" className="icon-btn" title={`${settingsLabel} (${settingsShortcut})`} aria-label={settingsLabel}
        aria-keyshortcuts={ariaSettingsShortcut} aria-haspopup="dialog" disabled={disabled || busy !== null} onClick={() => onLaunch(null)}>
        <Settings size={17} aria-hidden="true" />
      </button>
    </nav>
  );
}

function SlotFields({ number, value, change, models, chats }) {
  const { action, model, effort, chatId } = value;
  const selected = currentModel(models, model);
  const efforts = selected?.supportedReasoningEfforts ?? [];
  const key = shortcutPrefix + number;
  function changeAction(next) {
    if (next === 'empty') return change({ action: next });
    if (next === 'existing') return change({ action: next, chatId: '' });
    const defaults = defaultChatShortcuts();
    const initial = defaults[number - 1];
    const original = chats.find(chat => chat.id === chatId)?.runDefaults;
    const preset = model ? value : original ?? (initial.model ? initial : defaults[0]);
    change({ model: preset.model, effort: preset.effort, action: next });
  }
  return (
    <div className="shortcut-row" role="group" aria-label={key} data-windows-shortcuts={isWindows || undefined}>
      <kbd title={key}>{key}</kbd>
      <select aria-label={'Действие ' + key} data-slot-action={number} value={action}
        onChange={event => changeAction(event.target.value)}>
        <option value="empty">Не назначено</option>
        <option value="pin">Создать и привязать</option>
        <option value="existing">Чат из папки</option>
        <option value="new">Всегда новый</option>
      </select>
      {action === 'existing' ? (
        <select className="shortcut-chat" aria-label={'Чат ' + key} data-slot-chat={number} value={chatId} required
          onChange={event => change({ action, chatId: event.target.value })}>
          <option value="" disabled>{chats.length ? 'Выбери чат из папки' : 'В папке пока нет чатов'}</option>
          {chats.map(chat => <option key={chat.id} value={chat.id}>
            {chat.title}{chat.path === chat.title + '.md' ? '' : ' · ' + (chat.path || chat.workingDirectory || 'Codex')}
          </option>)}
        </select>
      ) : action === 'empty' ? <span className="shortcut-empty">Свободно</span> : <>
        <select aria-label={'Модель ' + key} data-slot-model={number} value={model}
          onChange={event => {
            const next = event.target.value;
            const available = currentModel(models, next)?.supportedReasoningEfforts;
            change({ action, model: next, effort: available?.some(item => item.reasoningEffort === effort) ? effort : undefined });
          }}>
          {!selected && <option value={model}>{model}</option>}
          {models?.map(item => <option key={item.id} value={item.model || item.id}>{modelName(item)}</option>)}
        </select>
        <select aria-label={'Глубина рассуждений ' + key} data-slot-effort={number}
          value={effort ?? ''} disabled={!efforts.length}
          onChange={event => change({ action, model, effort: event.target.value || undefined })}>
          <option value="">Авто</option>
          {effort && !efforts.some(item => item.reasoningEffort === effort) && <option value={effort}>{effortName(effort)}</option>}
          {efforts.map(({ reasoningEffort: id }) => (
            <option key={id} value={id}>{id === 'medium' ? 'Среднее · Normal' : effortName(id)}</option>
          ))}
        </select>
      </>}
    </div>
  );
}

export function ChatShortcutSettings({ slots, nodes, catalog, initial, save, close }) {
  const ref = useRef(null);
  const [values, setValues] = useState(() => slots.map(slot =>
    slot.action === 'existing' && !shortcutChat(slot, nodes) ? { action: 'empty' } : slot));
  const chats = useMemo(() => {
    const order = new Intl.Collator('ru', { numeric: true });
    return [...nodes.values()].filter(item => item.kind === 'chat' && !item.archived)
      .sort((a, b) => order.compare(a.title, b.title));
  }, [nodes]);
  useLayoutEffect(() => {
    const element = ref.current;
    element.showModal();
    element.querySelectorAll('[data-slot-action]')[initial ?? 0]?.focus();
    return () => element.close();
  }, [initial]);

  return (
    <dialog ref={ref} className="shortcut-settings name-dialog" aria-labelledby="chat-shortcuts-title"
      onKeyDown={event => event.stopPropagation()} onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <form onSubmit={event => { event.preventDefault(); save(values.map(cleanShortcut)); }}>
        <div className="dialog-head">
          <h2 id="chat-shortcuts-title">Быстрые чаты</h2>
          <button type="button" className="icon-btn" aria-label="Закрыть настройки" onClick={close}><X size={18} /></button>
        </div>
        <p>Выбери модель кнопкой или сочетанием клавиш и кликни на канвас. «Всегда новый» создаёт отдельный чат каждый раз. «Создать и привязать» запоминает поставленный чат и дальше открывает его во вкладке.</p>
        <div className="shortcut-row shortcut-head" aria-hidden="true">
          <span>Клавиши</span><span>Действие</span><span>Модель или чат</span><span>Рассуждения</span>
        </div>
        {values.map((value, index) => (
          <SlotFields key={index} number={index + 1} value={value} chats={chats} models={catalog.models}
            change={next => setValues(current => current.map((slot, i) => i === index ? next : slot))} />
        ))}
        {!catalog.models?.length && <p role="status">{catalog.models
          ? <>Не удалось получить список моделей.<button type="button" className="button outline" onClick={catalog.retry}>Повторить</button></>
          : 'Загружаем модели…'}</p>}
        <div className="dialog-actions">
          <button type="button" className="button outline" title="Восстановить начальные привязки. Все чаты сохранятся."
            onClick={() => setValues(defaultChatShortcuts())}><RotateCcw size={14} />Сбросить</button>
          <button type="button" className="button outline" onClick={close}>Отмена</button>
          <button type="submit" className="button primary">Сохранить</button>
        </div>
      </form>
    </dialog>
  );
}
