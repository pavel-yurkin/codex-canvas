import { useEffect, useId, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import './run-options.css';

const effortLabels = {
  none: 'Без рассуждений',
  minimal: 'Минимальное',
  low: 'Низкое',
  medium: 'Среднее',
  high: 'Высокое',
  xhigh: 'Очень высокое',
  max: 'Максимальное',
  ultra: 'Ультра',
};

function modelName(model) {
  return model.name || model.displayName || model.model || model.id;
}

function modelEfforts(model) {
  return model?.supportedReasoningEfforts ?? [];
}

function effortName(effort) {
  return effortLabels[effort] || effort;
}

export default function RunOptions({ options: overrides, onChange, disabled = false }) {
  const options = overrides ?? {};
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState(null);
  const [failed, setFailed] = useState(false);
  const wrapper = useRef(null);
  const trigger = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const titleId = useId();

  useEffect(() => {
    if (!open || models !== null || failed) return;
    const request = new AbortController();
    async function readModels() {
      try {
        const response = await fetch('/api/models', { signal: request.signal });
        if (!response.ok) throw new Error('Model list unavailable');
        const result = await response.json();
        if (!Array.isArray(result.models)) throw new Error('Invalid model list');
        if (!request.signal.aborted) setModels(result.models);
      } catch {
        if (!request.signal.aborted) setFailed(true);
      }
    }
    readModels();
    return () => request.abort();
  }, [open, models, failed]);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const document = wrapper.current?.ownerDocument;
    function dismissOutside(event) {
      if (!wrapper.current?.contains(event.target)) setOpen(false);
    }
    document?.addEventListener('pointerdown', dismissOutside, true);
    return () => document?.removeEventListener('pointerdown', dismissOutside, true);
  }, [open]);

  const automatic = models?.find(model => model.isDefault);
  const selected = options.model ? models?.find(model => model.id === options.model) : automatic;
  const efforts = modelEfforts(selected);
  const hasModels = Boolean(models?.length);

  function closePanel() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleKeys(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closePanel();
    } else if (['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.stopPropagation();
    }
  }

  function changeModel(event) {
    const model = event.target.value;
    const next = { ...options };
    if (model) next.model = model;
    else delete next.model;
    const chosen = model ? models.find(item => item.id === model) : automatic;
    if (!modelEfforts(chosen).some(item => item.reasoningEffort === options.effort)) {
      delete next.effort;
    }
    onChange(next);
  }

  function changeOption(key, value) {
    const next = { ...options };
    if (value) next[key] = value;
    else delete next[key];
    onChange(next);
  }

  function retryModels() {
    panel.current?.focus({ preventScroll: true });
    setFailed(false);
    setModels(null);
  }

  return (
    <div className="run-options nodrag nopan nowheel" ref={wrapper} onKeyDown={handleKeys}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onClick={event => event.stopPropagation()}>
      <button ref={trigger} className="run-options-trigger" type="button" title="Настройки запуска"
        aria-label="Настройки запуска" aria-haspopup="dialog" aria-expanded={open}
        aria-controls={open ? panelId : undefined} disabled={disabled}
        data-overridden={Boolean(options.model || options.effort || options.approvalPolicy || options.mode === 'plan')}
        onClick={() => setOpen(current => !current)}>
        <SlidersHorizontal size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {open && (
        <div ref={panel} id={panelId} className="run-options-panel" role="dialog"
          aria-labelledby={titleId} tabIndex={-1}>
          <div className="run-options-heading">
            <h2 id={titleId}>Настройки запуска</h2>
            <button type="button" className="run-options-close" aria-label="Закрыть настройки" onClick={closePanel}>
              <X size={15} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
          <label>
            <span>Модель</span>
            <select aria-label="Модель" value={options.model ?? ''} disabled={disabled || !hasModels} onChange={changeModel}>
              <option value="">{automatic ? `Автоматически · ${modelName(automatic)}` : 'Автоматически'}</option>
              {options.model && !selected && <option value={options.model}>{options.model}</option>}
              {models?.map(model => <option key={model.id} value={model.id}>{modelName(model)}</option>)}
            </select>
          </label>
          <label>
            <span>Глубина рассуждений</span>
            <select aria-label="Глубина рассуждений" value={options.effort ?? ''} disabled={disabled || !efforts.length}
              onChange={event => changeOption('effort', event.target.value)}>
              <option value="">{selected?.defaultReasoningEffort
                ? `Автоматически · ${effortName(selected.defaultReasoningEffort)}`
                : 'Автоматически'}</option>
              {options.effort && !efforts.some(item => item.reasoningEffort === options.effort) && (
                <option value={options.effort}>{effortName(options.effort)}</option>
              )}
              {efforts.map(({ reasoningEffort }) => (
                <option key={reasoningEffort} value={reasoningEffort}>{effortName(reasoningEffort)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Подтверждения</span>
            <select aria-label="Подтверждения" value={options.approvalPolicy ?? ''} disabled={disabled}
              onChange={event => changeOption('approvalPolicy', event.target.value)}>
              <option value="">В песочнице</option>
              <option value="on-request">Спрашивать при запросе</option>
            </select>
          </label>
          <label>
            <span>Режим работы</span>
            <select aria-label="Режим работы" value={options.mode ?? 'default'} disabled={disabled}
              onChange={event => changeOption('mode', event.target.value)}>
              <option value="default">Выполнение</option>
              <option value="plan">Планирование</option>
            </select>
          </label>
          {failed || models?.length === 0 ? (
            <div className="run-options-status">
              <span role="status">{failed ? 'Не удалось загрузить список моделей.' : 'Список моделей пуст.'}</span>
              <button type="button" onClick={retryModels}>Повторить</button>
            </div>
          ) : !hasModels && (
            <div className="run-options-status" role="status">Загружаем модели…</div>
          )}
        </div>
      )}
    </div>
  );
}
