import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, RefreshCw, SlidersHorizontal, X, Zap } from 'lucide-react';
import { api } from './board.js';
import { changeModel, currentModel, supportsSpeed } from './chat-run-options.js';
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
  persistent: 'Длительная работа',
};

export function modelName(model) {
  return model.displayName || model.model || model.id;
}

export function effortName(effort) {
  return effortLabels[effort] || effort;
}

// One catalog per workspace, even when many cards and two chat tabs are visible.
export function useModelCatalog(enabled) {
  const [models, setModels] = useState(null);
  useEffect(() => {
    if (!enabled || models !== null) return;
    let active = true;
    api('/models').then(result => {
      if (active) setModels(Array.isArray(result.models) ? result.models : []);
    }).catch(() => { if (active) setModels([]); });
    return () => { active = false; };
  }, [enabled, models]);
  return useMemo(() => ({ models, retry: () => setModels(null) }), [models]);
}

function OptionSelect({ label, quick, kind, value, display, disabled, onChange, children, icon, title }) {
  return (
    <label className={quick ? 'quick-select quick-' + kind : undefined} title={title ?? (quick ? label + ' · ' + display : undefined)}>
      {quick && icon}
      <span aria-hidden="true">{quick ? display : label}</span>
      {quick && <ChevronDown size={13} aria-hidden="true" />}
      <select aria-label={label} value={value ?? ''} disabled={disabled} onChange={event => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  );
}

const speedLabels = { default: 'Обычная скорость', fast: 'Fast', ultrafast: 'Ultrafast' };

function SpeedControl({ model, tier = 'default', loading, quick, disabled, onChange }) {
  const active = tier !== 'default';
  const bolt = <Zap size={15} strokeWidth={1.9} fill={active ? 'currentColor' : 'none'} aria-hidden="true" />;
  // Keep the one-click toggle when the model offers only Fast. A saved
  // Ultrafast selection must remain visible and resettable if access changes.
  if (model?.supportsUltrafast || tier === 'ultrafast') {
    return (
      <OptionSelect label="Ускорение" quick={quick} kind="speed" value={tier}
        display={active ? speedLabels[tier] : 'Ускорение'} disabled={disabled} onChange={onChange}
        title={speedLabels[tier] + ' · Ускорение может расходовать больше лимита'}
        icon={<>{bolt}{tier === 'ultrafast' && bolt}</>}>
        {Object.entries(speedLabels).map(([id, name]) => {
          const supported = supportsSpeed(model, id);
          if (!supported && id !== tier) return null;
          return <option key={id} value={id} disabled={!supported}>{name}{!supported && !loading && ' · недоступно'}</option>;
        })}
      </OptionSelect>
    );
  }
  const hint = active ? 'Отключить ускорение'
    : loading ? 'Загружаем модели…'
      : !model?.supportsFast ? 'Ускорение недоступно для этой модели'
        : 'Включить ускорение · может расходовать больше лимита';
  return (
    <button type="button" className="run-speed" aria-label="Ускорение" aria-pressed={active}
      title={hint} disabled={disabled || (!active && !model?.supportsFast)}
      onClick={() => onChange(active ? 'default' : 'fast')}>
      {bolt}
      <span>Ускорение</span>
    </button>
  );
}

function ModelControls({ catalog, options = {}, onChange, disabled, quick = false }) {
  const { models, retry } = catalog;
  const automatic = currentModel(models);
  const selected = currentModel(models, options.model);
  const efforts = selected?.supportedReasoningEfforts ?? [];
  const unavailable = !models?.length;
  const display = selected ? modelName(selected) : options.model || 'Авто';
  const effort = options.effort ?? selected?.defaultReasoningEffort;
  return (
    <>
      <OptionSelect label="Модель" quick={quick} kind="model" display={display}
        value={selected && options.model ? selected.model || selected.id : options.model}
        onChange={value => onChange(changeModel(options, value, models))} disabled={disabled || unavailable}>
        <option value="">{automatic ? 'Автоматически · ' + modelName(automatic) : 'Автоматически'}</option>
        {options.model && !selected && <option value={options.model}>{options.model}</option>}
        {models?.map(model => <option key={model.id} value={model.model || model.id}>{modelName(model)}</option>)}
      </OptionSelect>
      {(!quick || efforts.length > 0) && (
        <OptionSelect label="Глубина рассуждений" quick={quick} kind="effort" display={effortName(effort) || 'Авто'}
          value={options.effort} disabled={disabled || !efforts.length}
          onChange={value => onChange({ ...options, effort: value || undefined })}>
          <option value="">{selected?.defaultReasoningEffort
            ? 'Автоматически · ' + effortName(selected.defaultReasoningEffort) : 'Автоматически'}</option>
          {options.effort && !efforts.some(item => item.reasoningEffort === options.effort) && (
            <option value={options.effort}>{effortName(options.effort)}</option>
          )}
          {efforts.map(({ reasoningEffort }) => (
            <option key={reasoningEffort} value={reasoningEffort}>{effortName(reasoningEffort)}</option>
          ))}
        </OptionSelect>
      )}
      <SpeedControl model={selected} tier={options.serviceTier} loading={!models} quick={quick} disabled={disabled}
        onChange={serviceTier => onChange({ ...options, serviceTier })} />
      {models?.length === 0 && (
        <button type="button" className="run-retry" onClick={retry} title="Повторить загрузку моделей"
          aria-label="Повторить загрузку моделей"><RefreshCw size={14} />{!quick && 'Загрузить модели снова'}</button>
      )}
    </>
  );
}

export function ComposerOptions(props) {
  return (
    <div className="run-quick" role="group" aria-label="Параметры чата">
      <ModelControls {...props} quick />
    </div>
  );
}

export default function RunOptions({ options = {}, onChange, catalog, disabled = false }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef(null);
  const trigger = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const titleId = useId();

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

  function changeOption(key, value) {
    const next = { ...options };
    if (value) next[key] = value;
    else delete next[key];
    onChange(next);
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
        data-overridden={Boolean(options.model || options.effort || options.approvalPolicy || (options.serviceTier && options.serviceTier !== 'default') || options.mode === 'plan')}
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
          <ModelControls catalog={catalog} options={options} onChange={onChange} disabled={disabled} />
          <label>
            <span>Подтверждения</span>
            <select aria-label="Подтверждения" value={options.approvalPolicy ?? ''} disabled={disabled}
              onChange={event => changeOption('approvalPolicy', event.target.value)}>
              <option value="">По умолчанию Codex</option>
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
          {!catalog.models?.length && <div className="run-options-status" role="status">
            {catalog.models ? 'Нет доступных моделей.' : 'Загружаем модели…'}
          </div>}
        </div>
      )}
    </div>
  );
}
