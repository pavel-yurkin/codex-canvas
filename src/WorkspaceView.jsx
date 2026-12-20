import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Columns2, FileText, PanelsTopLeft, Square, X } from 'lucide-react';
import './workspace-view.css';

const dividerWidth = 8;
const canvasId = 'canvas';
const paneNames = { left: 'Левая панель', right: 'Правая панель' };
const columnFor = id => id === 'right' ? 3 : 1;
const tabIdFor = (prefix, id) => prefix + '-tab-' + id;
const panelIdFor = (prefix, id) => prefix + '-panel-' + id;

function WorkspaceHeader({ pane, prefix, focused, split, dropTarget, onFocus, onSelect, onClose, onSplit,
  onMerge, onMove, onDragStart, onDragEnd }) {
  const tabsRef = useRef(null);
  const active = pane.tabs.find(tab => tab.id === pane.activeId);
  const moveDirection = pane.id === 'left' ? 'вправо' : 'влево';
  const MoveIcon = pane.id === 'left' ? ArrowRight : ArrowLeft;
  const otherPane = pane.id === 'left' ? 'right' : 'left';

  useEffect(() => {
    tabsRef.current?.querySelector('.workspace-tab[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pane.activeId]);

  function navigate(event, index, tab) {
    if (event.key === 'Delete' && tab.kind !== 'canvas') {
      event.preventDefault();
      event.stopPropagation();
      if (!tab.saving) onClose(tab.id);
      return;
    }

    const last = pane.tabs.length - 1;
    const target = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    tabsRef.current?.querySelectorAll('[role="tab"]')[target]?.focus({ preventScroll: true });
    onSelect(pane.id, pane.tabs[target].id);
  }

  return (
    <header className="workspace-header" data-workspace-pane={pane.id} data-focused={focused}
      data-drop-target={dropTarget} style={{ gridColumn: columnFor(pane.id) }}
      onPointerDownCapture={onFocus} onFocusCapture={onFocus}>
      <div className="workspace-tabs" role="tablist" aria-label={split
        ? pane.id === 'left' ? 'Вкладки левой панели' : 'Вкладки правой панели'
        : 'Вкладки рабочей области'} ref={tabsRef}>
        {pane.tabs.map((tab, index) => {
          const selected = tab.id === pane.activeId;
          const Icon = tab.kind === 'canvas' ? PanelsTopLeft : FileText;
          return (
            <div className="workspace-tab" key={tab.id} data-active={selected} role="presentation">
              <button className="workspace-tab-label" id={tabIdFor(prefix, tab.id)} type="button" role="tab"
                aria-selected={selected} aria-controls={tab.kind === 'canvas' || selected ? panelIdFor(prefix, tab.id) : undefined}
                aria-label={tab.dirty ? tab.title + ', есть изменения' : undefined}
                tabIndex={selected ? 0 : -1} title={tab.title} draggable
                onClick={() => onSelect(pane.id, tab.id)} onKeyDown={event => navigate(event, index, tab)}
                onDragStart={event => onDragStart(event, tab, pane.id)} onDragEnd={onDragEnd}>
                <Icon size={15} aria-hidden="true" />
                <span>{tab.title}</span>
                {tab.dirty && <i className="workspace-tab-dirty" aria-hidden="true" />}
              </button>
              {tab.kind !== 'canvas' && (
                <button className="workspace-tab-close" type="button"
                  aria-label={`Закрыть вкладку «${tab.title}»`} title="Закрыть вкладку"
                  tabIndex={selected ? 0 : -1} disabled={tab.saving} onClick={() => onClose(tab.id)}>
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="workspace-pane-actions">
        {split && active && (
          <button className="workspace-action" type="button" disabled={active.saving}
            aria-label={`Переместить вкладку «${active.title}» ${moveDirection}`}
            title={`Переместить вкладку ${moveDirection}`} onClick={() => onMove(active.id, otherPane)}>
            <MoveIcon size={16} aria-hidden="true" />
          </button>
        )}
        {!split && (
          <button className="workspace-action" type="button" aria-label="Разделить рабочую область"
            title="Разделить рабочую область" onClick={() => onSplit()}>
            <Columns2 size={16} aria-hidden="true" />
          </button>
        )}
        {split && pane.id === 'right' && (
          <button className="workspace-action" type="button" aria-label="Объединить панели"
            title="Объединить панели" onClick={() => onMerge()}>
            <Square size={15} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
}

export default function WorkspaceView({ panes, focusedPane, onFocusPane, onSelect, onClose, onSplit, onMerge,
  onMove, canvas, renderDocument }) {
  const prefix = useId();
  const root = useRef(null);
  const dividerDrag = useRef(null);
  const tabDrag = useRef(null);
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = useState(50);
  const [resizing, setResizing] = useState(false);
  const [dropPane, setDropPane] = useState(null);
  const split = panes.length > 1;
  const canvasPane = panes.find(pane => pane.tabs.some(tab => tab.id === canvasId));
  const canvasVisible = canvasPane?.activeId === canvasId;
  const availableWidth = Math.max(1, width - dividerWidth);
  const minimum = Math.min(42, Math.max(20, Math.ceil(220 / availableWidth * 100)));
  const maximum = 100 - minimum;
  const clamp = value => Math.max(minimum, Math.min(maximum, value));
  const partition = clamp(ratio);

  useEffect(() => {
    const element = root.current;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function focusPane(id) {
    if (id && id !== focusedPane) onFocusPane(id);
  }

  function startResize(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    dividerDrag.current = { id: event.pointerId, x: event.clientX, ratio: partition };
    setResizing(true);
  }

  function resize(event) {
    const drag = dividerDrag.current;
    if (drag?.id !== event.pointerId) return;
    setRatio(clamp(drag.ratio + (event.clientX - drag.x) / availableWidth * 100));
  }

  function finishResize(event) {
    if (dividerDrag.current?.id !== event.pointerId) return;
    dividerDrag.current = null;
    setResizing(false);
  }

  function resizeKeys(event) {
    const step = event.shiftKey ? 10 : 4;
    const next = {
      ArrowLeft: partition - step,
      ArrowRight: partition + step,
      Home: minimum,
      End: maximum,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    setRatio(clamp(next));
  }

  function startTabDrag(event, tab, paneId) {
    if (!split || tab.saving) {
      event.preventDefault();
      return;
    }
    tabDrag.current = { id: tab.id, paneId };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-codex-workspace-tab', tab.id);
  }

  function endTabDrag() {
    tabDrag.current = null;
    setDropPane(null);
  }

  function tabDropTarget(event) {
    const drag = tabDrag.current;
    if (!drag) return null;
    const target = event.target.closest('[data-workspace-pane]')?.dataset.workspacePane;
    return target && target !== drag.paneId ? target : null;
  }

  function dragOver(event) {
    if (!tabDrag.current) return;
    const target = tabDropTarget(event);
    setDropPane(target);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }

  function drop(event) {
    const target = tabDropTarget(event);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const { id } = tabDrag.current;
    endTabDrag();
    onMove(id, target);
  }

  const dividerValue = Math.round(partition);

  return (
    <section className="workspace-view" ref={root} aria-label="Рабочая область"
      data-split={split} data-resizing={resizing}
      style={{ '--workspace-left': partition + 'fr', '--workspace-right': 100 - partition + 'fr',
        '--workspace-divider-width': dividerWidth + 'px' }}
      onDragOver={dragOver} onDrop={drop}>
      {panes.map(pane => (
        <WorkspaceHeader key={pane.id} pane={pane} prefix={prefix} split={split}
          focused={pane.id === focusedPane} dropTarget={pane.id === dropPane}
          onFocus={() => focusPane(pane.id)} onSelect={onSelect} onClose={onClose} onSplit={onSplit}
          onMerge={onMerge} onMove={onMove} onDragStart={startTabDrag} onDragEnd={endTabDrag} />
      ))}
      <div key="mounted-workspace-canvas" className="workspace-pane workspace-canvas" role="tabpanel"
        id={panelIdFor(prefix, canvasId)} aria-labelledby={tabIdFor(prefix, canvasId)}
        data-workspace-pane={canvasPane?.id} data-visible={canvasVisible}
        data-drop-target={canvasPane?.id === dropPane} aria-hidden={!canvasVisible || undefined}
        inert={!canvasVisible || undefined} style={{ gridColumn: columnFor(canvasPane?.id) }}
        onPointerDownCapture={() => focusPane(canvasPane?.id)} onFocusCapture={() => focusPane(canvasPane?.id)}>
        {canvas}
      </div>
      {panes.map(pane => {
        const active = pane.tabs.find(tab => tab.id === pane.activeId);
        if (active?.kind === 'canvas') return null;
        const focus = () => focusPane(pane.id);
        return (
          <div className="workspace-pane workspace-document" key={active?.id ?? pane.id}
            id={active ? panelIdFor(prefix, active.id) : undefined} role={active ? 'tabpanel' : 'region'}
            aria-labelledby={active ? tabIdFor(prefix, active.id) : undefined}
            aria-label={active ? undefined : paneNames[pane.id]} data-workspace-pane={pane.id}
            data-drop-target={pane.id === dropPane} style={{ gridColumn: columnFor(pane.id) }}
            onPointerDownCapture={focus} onFocusCapture={focus}>
            {active ? renderDocument(active.id) : <p className="workspace-pane-empty">Перетащи вкладку сюда</p>}
          </div>
        );
      })}
      {split && (
        <div className="workspace-divider" tabIndex={0} role="separator" aria-orientation="vertical"
          aria-label="Ширина левой панели" aria-valuenow={dividerValue} aria-valuetext={dividerValue + '%'}
          aria-valuemin={minimum} aria-valuemax={maximum} title="Изменить ширину панелей"
          onPointerDown={startResize} onPointerMove={resize} onPointerUp={finishResize}
          onPointerCancel={finishResize} onLostPointerCapture={finishResize} onKeyDown={resizeKeys}
          onDoubleClick={() => setRatio(50)} />
      )}
    </section>
  );
}
