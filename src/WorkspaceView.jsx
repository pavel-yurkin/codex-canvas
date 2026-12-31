import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Columns2, CopyX, FileText, Globe, History, LoaderCircle, LockKeyhole, MessageSquare, MessageSquarePlus,
  PanelRightClose, PanelsTopLeft, Pin, PinOff, Plus, Presentation, Table2, Search, Square, X } from 'lucide-react';
import { isContextMenuKey } from './CanvasContextMenu.jsx';
import { pinItemLabel, unpinItemLabel } from './PinnedItem.jsx';
import { CANVAS_TAB_ID as canvasId } from './workspace-tabs.js';
import { maxSiteAddressLength, siteAddress } from './web-links.js';
import WebTab from './WebTab.jsx';
import './canvas-menu.css';
import './workspace-view.css';

const dividerWidth = 8;
const paneNames = { left: 'Левая панель', right: 'Правая панель' };
const columnFor = id => id === 'right' ? 3 : 1;
const tabIdFor = (prefix, id) => prefix + '-tab-' + id;
const panelIdFor = (prefix, id) => prefix + '-panel-' + id;
const tabIcons = { canvas: PanelsTopLeft, web: Globe, chat: MessageSquare, markdown: FileText, presentation: Presentation, spreadsheet: Table2 };
const canClose = tab => tab.kind !== 'canvas' && !tab.saving && !tab.pinned;

function TabPopup({ popup, setPopup, label, children }) {
  const ref = useRef(null);
  const picker = !popup.tabId;

  useLayoutEffect(() => {
    const element = ref.current;
    function position() {
      const { left, bottom } = popup.anchor.getBoundingClientRect();
      const x = popup.x ?? left;
      const y = popup.y ?? bottom + 5;
      element.style.left = Math.max(8, Math.min(x, window.innerWidth - element.offsetWidth - 8)) + 'px';
      element.style.top = Math.max(8, Math.min(y, window.innerHeight - element.offsetHeight - 8)) + 'px';
      if (picker) element.style.maxHeight = Math.max(96, window.innerHeight - y - 8) + 'px';
    }
    function outside(event) {
      if (!element.contains(event.target) && !(picker && popup.anchor.contains(event.target))) setPopup(null);
    }
    position();
    element.querySelector('input, button:not(:disabled)')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', position);
    };
  }, [popup, picker, setPopup]);

  function navigate(event) {
    event.stopPropagation();
    if (event.isComposing || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setPopup(null);
      popup.anchor.focus({ preventScroll: true });
      return;
    }
    if (event.target.tagName === 'INPUT' && !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const options = [...ref.current.querySelectorAll('input,button:not(:disabled)')];
    const index = options.indexOf(event.target);
    const next = {
      ArrowDown: (index + 1) % options.length,
      ArrowUp: index <= 0 ? options.length - 1 : index - 1,
      Home: 0, End: options.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    options[next]?.focus();
  }

  return createPortal(
    <div className={'canvas-context-menu workspace-tab-popup' + (picker ? ' workspace-tab-picker' : '')}
      role={picker ? 'dialog' : 'menu'} aria-label={label} ref={ref}
      onContextMenu={event => event.preventDefault()} onKeyDown={navigate}
      onBlur={event => {
        const next = event.relatedTarget;
        if (next && !ref.current?.contains(next) && !(picker && next === popup.anchor)) setPopup(null);
      }}>
      {children}
    </div>, document.body,
  );
}

function TabPicker({ items, pick, openSite }) {
  const [query, setQuery] = useState('');
  const [address, setAddress] = useState('');
  const [invalid, setInvalid] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const matches = term ? items.filter(item => item.title.toLocaleLowerCase().includes(term)) : items;
  function submitAddress(event) {
    event.preventDefault();
    const url = siteAddress(address);
    if (url) openSite(url);
    else setInvalid(true);
  }
  return (
    <>
      <form className="workspace-tab-search workspace-tab-url" onSubmit={submitAddress}>
        <Globe size={16} aria-hidden="true" />
        <input value={address} aria-label="Введите URL" placeholder="Введите URL" dir="ltr"
          inputMode="url" autoComplete="off" spellCheck={false} maxLength={maxSiteAddressLength} aria-invalid={invalid}
          onChange={event => { setAddress(event.target.value); setInvalid(false); }} />
        <button className="workspace-action" type="submit" aria-label="Перейти по URL" title="Перейти по URL">
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
      {invalid && <p className="canvas-context-menu-label" role="alert">Укажи адрес сайта, например https://example.com.</p>}
      <label className="workspace-tab-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" value={query} aria-label="Поиск по папке" placeholder="Поиск по папке"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!term) pick(null);
            else if (matches.length) pick(matches[0].id);
          }} />
      </label>
      {!term && <button className="canvas-context-menu-item workspace-tab-create" type="button" onClick={() => openSite('')}>
        <Globe size={16} aria-hidden="true" />Открыть сайт
      </button>}
      {!term && <button className="canvas-context-menu-item workspace-tab-create" type="button" onClick={() => pick(null)}>
        <MessageSquarePlus size={16} aria-hidden="true" />Новый чат
      </button>}
      <div className="workspace-tab-results">
        {matches.map(item => {
          const Icon = tabIcons[item.kind];
          return (
            <button type="button" className="canvas-context-menu-item" key={item.id} title={item.title}
              onClick={() => pick(item.id)}>
              <Icon size={16} aria-hidden="true" />
              <span>{item.title}</span>
            </button>
          );
        })}
        {term && !matches.length && <p className="canvas-context-menu-label" role="status">Ничего не найдено</p>}
      </div>
    </>
  );
}

function WorkspaceHeader({ pane, prefix, focused, split, dropTarget, onFocus, onSelect, onClose, onCloseMany, onSplit,
  onMerge, onMove, onDragStart, items, onPick, onOpenSite, canReopen, onReopen, onPin, floatingNodeIds, onFloatingPin }) {
  const tabsRef = useRef(null);
  const addRef = useRef(null);
  const [popup, setPopup] = useState(null);
  const pickerOpen = Boolean(popup && !popup.tabId);
  const menuTab = popup?.tabId && pane.tabs.find(tab => tab.id === popup.tabId);
  const activeIndex = pane.tabs.findIndex(tab => tab.id === pane.activeId);
  const active = pane.tabs[activeIndex];
  const floating = floatingNodeIds?.has(active?.id) ?? false;
  const moveDirection = pane.id === 'left' ? 'вправо' : 'влево';
  const MoveIcon = pane.id === 'left' ? ArrowRight : ArrowLeft;
  const otherPane = pane.id === 'left' ? 'right' : 'left';

  useEffect(() => {
    tabsRef.current?.querySelector('.workspace-tab[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pane.activeId, activeIndex]);

  useEffect(() => {
    if (!focused) return;
    function shortcut(event) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey
        || (event.code !== 'KeyT' && event.key.toLowerCase() !== 't') || event.isComposing || event.defaultPrevented
        || event.target.closest?.('.pinned-panel')
        || document.querySelector('dialog[open], [aria-modal="true"]') || addRef.current?.closest('[inert]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) addRef.current?.click();
    }
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, [focused]);

  function menuActions(tab) {
    const others = pane.tabs.filter(item => item !== tab && canClose(item)).map(item => item.id);
    const right = pane.tabs.slice(pane.tabs.indexOf(tab) + 1).filter(canClose).map(item => item.id);
    const actions = [
      split
        ? [MoveIcon, 'Переместить ' + moveDirection, !tab.saving, () => onMove(tab.id, otherPane)]
        : [Columns2, 'Разделить вправо', !tab.saving, () => onSplit(tab.kind === 'canvas' ? undefined : tab.id)],
      [X, 'Закрыть вкладку', canClose(tab), () => onClose(tab.id)],
      [CopyX, 'Закрыть другие вкладки', others.length, () => onCloseMany(others)],
      [PanelRightClose, 'Закрыть вкладки справа', right.length, () => onCloseMany(right)],
      [History, 'Открыть закрытую вкладку', canReopen, onReopen],
    ];
    if (tab.kind !== 'canvas') {
      actions.unshift([tab.pinned ? PinOff : Pin, tab.pinned ? 'Открепить вкладку' : 'Закрепить вкладку', true, () => onPin(tab.id)]);
    }
    return actions.map(([Icon, title, enabled, action]) => (
      <button key={title} className="canvas-context-menu-item" role="menuitem" type="button"
        disabled={!enabled} tabIndex={-1} onClick={() => { setPopup(null); action(); }}>
        <Icon size={16} aria-hidden="true" />{title}
      </button>
    ));
  }

  function navigate(event, index, tab) {
    if (isContextMenuKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      setPopup({ tabId: tab.id, anchor: event.currentTarget });
      return;
    }
    if (event.key === 'Delete' && tab.kind !== 'canvas') {
      event.preventDefault();
      event.stopPropagation();
      if (canClose(tab)) onClose(tab.id);
      return;
    }

    const last = pane.tabs.length - 1;
    if (event.altKey && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      const left = event.key === 'ArrowLeft';
      if (!tab.saving && (left ? index > 0 : index < last)) onMove(tab.id, pane.id, left ? index - 1 : index + 2);
      return;
    }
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
      data-drop-target={Boolean(dropTarget)} style={{ gridColumn: columnFor(pane.id) }}
      onPointerDownCapture={onFocus} onFocusCapture={onFocus}>
      <div className="workspace-tabs" role="tablist" aria-label={split
        ? pane.id === 'left' ? 'Вкладки левой панели' : 'Вкладки правой панели'
        : 'Вкладки рабочей области'} ref={tabsRef}
        onWheel={event => {
          if (!event.deltaX && !event.ctrlKey && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY;
        }}>
        {pane.tabs.map((tab, index) => {
          const selected = tab.id === pane.activeId;
          const Icon = tabIcons[tab.kind];
          const insert = dropTarget?.index === index ? 'before'
            : dropTarget?.index === pane.tabs.length && index === pane.tabs.length - 1 ? 'after' : undefined;
          return (
            <div className="workspace-tab" key={tab.id} data-active={selected} data-insert={insert} role="presentation"
              onContextMenu={event => {
                event.preventDefault();
                setPopup({ tabId: tab.id, anchor: event.currentTarget.querySelector('[role="tab"]'), x: event.clientX, y: event.clientY });
              }}
              onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
              onAuxClick={event => { if (event.button === 1 && canClose(tab)) onClose(tab.id); }}>
              <button className="workspace-tab-label" id={tabIdFor(prefix, tab.id)} type="button" role="tab"
                aria-selected={selected} aria-controls={tab.kind === 'canvas' || selected ? panelIdFor(prefix, tab.id) : undefined}
                aria-label={tab.dirty ? tab.title + ', есть изменения' : tab.running ? tab.title + ', Codex отвечает' : undefined}
                aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Shift+F10"
                tabIndex={selected ? 0 : -1} title={tab.writerLocked ? tab.title + ' · Открыт в Codex' : tab.title} draggable={false}
                onClick={() => onSelect(pane.id, tab.id)} onKeyDown={event => navigate(event, index, tab)}
                onPointerDown={event => onDragStart(event, tab, pane.id)}>
                {tab.writerLocked ? <LockKeyhole size={15} className="writer-lock-icon" aria-label="Чат открыт в Codex" />
                  : <Icon size={15} aria-hidden="true" />}
                <span>{tab.title}</span>
                {tab.running && <LoaderCircle className="workspace-tab-running" size={13} aria-hidden="true" />}
                {tab.dirty && <i className="workspace-tab-dirty" aria-hidden="true" />}
              </button>
              {tab.pinned ? (
                <button className="workspace-tab-close workspace-tab-pin" type="button" onClick={() => onPin(tab.id)}
                  title="Открепить вкладку" aria-label={`Открепить вкладку «${tab.title}»`} tabIndex={selected ? 0 : -1}>
                  <Pin size={13} aria-hidden="true" />
                </button>
              ) : tab.kind !== 'canvas' && (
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
      <button className="workspace-action workspace-add-tab" type="button" ref={addRef}
        aria-label="Новая вкладка" aria-haspopup="dialog" aria-expanded={pickerOpen} title="Новая вкладка"
        aria-keyshortcuts="Meta+t Control+t"
        onClick={() => {
          if (pickerOpen) addRef.current.focus({ preventScroll: true });
          setPopup(pickerOpen ? null : { anchor: addRef.current });
        }}>
        <Plus size={17} aria-hidden="true" />
      </button>
      {(pickerOpen || menuTab) && (
        <TabPopup popup={popup} setPopup={setPopup} label={pickerOpen ? 'Новая вкладка' : menuTab.title}>
          {pickerOpen ? <TabPicker items={items} pick={id => { setPopup(null); onPick(id, pane.id); }}
            openSite={url => { setPopup(null); onOpenSite(url, pane.id); }} /> : menuActions(menuTab)}
        </TabPopup>
      )}
      <div className="workspace-pane-actions">
        {active?.pinnable && onFloatingPin && (
          <button type="button" className="workspace-action" aria-pressed={floating}
            aria-label={floating ? unpinItemLabel : pinItemLabel} title={floating ? unpinItemLabel : pinItemLabel}
            onClick={() => onFloatingPin(active.id)}>
            {floating ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
          </button>
        )}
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
  onMove, canvas, renderDocument, onCloseMany, onReopen, canReopen, onPin, onPick, items = [], ratio = 50, onRatioChange,
  floatingNodeIds, onFloatingPin, onOpenSite, onSiteChange }) {
  const prefix = useId();
  const root = useRef(null);
  const dividerDrag = useRef(null);
  const tabDrag = useRef(null);
  const dragLabel = useRef(null);
  const suppressClick = useRef(false);
  const [width, setWidth] = useState(0);
  const [resizing, setResizing] = useState(false);
  const [dropTarget, setDropTarget] = useState(null);
  const split = panes.length > 1;
  const canvasPane = panes.find(pane => pane.tabs.some(tab => tab.id === canvasId));
  const canvasVisible = canvasPane?.activeId === canvasId;
  const availableWidth = Math.max(1, width - dividerWidth);
  const minimum = width ? Math.min(42, Math.max(20, Math.ceil(220 / availableWidth * 100))) : 20;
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
    onRatioChange(clamp(drag.ratio + (event.clientX - drag.x) / availableWidth * 100));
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
    onRatioChange(clamp(next));
  }

  function startTabDrag(event, tab, paneId) {
    if (tab.saving || event.button !== 0 || !event.isPrimary || tabDrag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    tabDrag.current = {
      pointer: event.pointerId, id: tab.id, title: tab.title, paneId, moving: false,
      x: event.clientX, y: event.clientY,
    };
  }

  function endTabDrag(event) {
    if (tabDrag.current?.pointer !== event.pointerId) return;
    dragLabel.current.hidden = true;
    tabDrag.current = null;
    setDropTarget(null);
  }

  function tabDropTarget(event) {
    const drag = tabDrag.current;
    // The pointer stays captured by the source tab while crossing the divider or a document.
    const pane = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-workspace-pane]');
    if (!drag || !pane || !root.current.contains(pane)) return null;
    const paneId = pane.dataset.workspacePane;
    const strip = pane.querySelector('.workspace-tabs');
    if (strip) {
      // Slots are in the original order, before removing the dragged tab.
      const { left, right } = strip.getBoundingClientRect();
      if (event.type === 'pointermove') {
        if (event.clientX < left + 18) strip.scrollLeft -= 18;
        if (event.clientX > right - 18) strip.scrollLeft += 18;
      }
      const tabs = strip.querySelectorAll('.workspace-tab');
      let index = 0;
      for (const tab of tabs) {
        const bounds = tab.getBoundingClientRect();
        if (event.clientX < bounds.left + bounds.width / 2) break;
        index++;
      }
      return { paneId, index };
    }
    if (drag.paneId !== paneId) return { paneId };
    const { right, width } = pane.getBoundingClientRect();
    return !split && drag.id !== canvasId && event.clientX > right - width / 4 ? { split: true } : null;
  }

  function dragOver(event) {
    const drag = tabDrag.current;
    if (drag?.pointer !== event.pointerId) return;
    const label = dragLabel.current;
    if (!drag.moving) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      drag.moving = true;
      label.textContent = drag.title;
      label.hidden = false;
    }
    label.style.transform = `translate(${event.clientX + 10}px, ${event.clientY + 10}px)`;
    const target = tabDropTarget(event);
    setDropTarget(current => current?.paneId === target?.paneId && current?.index === target?.index
      && current?.split === target?.split ? current : target);
  }

  function drop(event) {
    const drag = tabDrag.current;
    if (drag?.pointer !== event.pointerId) return;
    if (!drag.moving) return endTabDrag(event);
    suppressClick.current = true;
    const target = tabDropTarget(event);
    endTabDrag(event);
    if (target?.split) onSplit(drag.id);
    else if (target) onMove(drag.id, target.paneId, target.index);
  }

  const dividerValue = Math.round(partition);

  return (
    <section className="workspace-view" ref={root} aria-label="Рабочая область"
      data-split={split} data-resizing={resizing}
      style={{ '--workspace-left': partition + 'fr', '--workspace-right': 100 - partition + 'fr',
        '--workspace-divider-width': dividerWidth + 'px' }}
      onPointerMove={dragOver} onPointerUp={drop} onPointerCancel={endTabDrag} onLostPointerCapture={endTabDrag}
      onPointerDownCapture={() => { suppressClick.current = false; }}
      onClickCapture={event => {
        if (event.detail && suppressClick.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
      <span className="workspace-drag-label" aria-hidden="true" ref={dragLabel} hidden />
      {panes.map(pane => (
        <WorkspaceHeader key={pane.id} pane={pane} prefix={prefix} split={split}
          focused={pane.id === focusedPane} dropTarget={pane.id === dropTarget?.paneId ? dropTarget : null}
          items={items} onPick={onPick} onOpenSite={onOpenSite} onCloseMany={onCloseMany} canReopen={canReopen} onReopen={onReopen} onPin={onPin}
          floatingNodeIds={floatingNodeIds} onFloatingPin={onFloatingPin}
          onFocus={() => focusPane(pane.id)} onSelect={onSelect} onClose={onClose} onSplit={onSplit}
          onMerge={onMerge} onMove={onMove} onDragStart={startTabDrag} />
      ))}
      <div key="mounted-workspace-canvas" className="workspace-pane workspace-canvas" role="tabpanel"
        id={panelIdFor(prefix, canvasId)} aria-labelledby={tabIdFor(prefix, canvasId)}
        data-workspace-pane={canvasPane?.id} data-visible={canvasVisible}
        data-drop-target={canvasPane?.id === dropTarget?.paneId && dropTarget?.index === undefined} aria-hidden={!canvasVisible || undefined}
        inert={!canvasVisible || undefined} style={{ gridColumn: columnFor(canvasPane?.id) }}
        onPointerDownCapture={() => focusPane(canvasPane?.id)} onFocusCapture={() => focusPane(canvasPane?.id)}>
        {canvas}
      </div>
      {/* Keep each website's browsing context when switching tabs or moving between panes. */}
      {panes.flatMap(pane => pane.tabs.filter(tab => tab.kind === 'web').map(tab => {
        const visible = pane.activeId === tab.id;
        const focus = () => focusPane(pane.id);
        return (
          <div className="workspace-pane workspace-document" key={tab.id} hidden={!visible} role="tabpanel"
            id={panelIdFor(prefix, tab.id)} aria-labelledby={tabIdFor(prefix, tab.id)}
            data-workspace-pane={pane.id} style={{ gridColumn: columnFor(pane.id) }}
            onPointerDownCapture={focus} onFocusCapture={focus}>
            <WebTab tab={tab} visible={visible} focused={visible && pane.id === focusedPane}
              onFocus={focus} onOpen={url => onOpenSite(url, pane.id)} onChange={value => onSiteChange(tab.id, value)} />
          </div>
        );
      }))}
      {panes.map(pane => {
        const active = pane.tabs.find(tab => tab.id === pane.activeId);
        if (active?.kind === 'canvas' || active?.kind === 'web') return null;
        const focus = () => focusPane(pane.id);
        return (
          <div className="workspace-pane workspace-document" key={active?.id ?? pane.id}
            id={active ? panelIdFor(prefix, active.id) : undefined} role={active ? 'tabpanel' : 'region'}
            aria-labelledby={active ? tabIdFor(prefix, active.id) : undefined}
            aria-label={active ? undefined : paneNames[pane.id]} data-workspace-pane={pane.id}
            data-drop-target={pane.id === dropTarget?.paneId && dropTarget?.index === undefined} style={{ gridColumn: columnFor(pane.id) }}
            onPointerDownCapture={focus} onFocusCapture={focus}>
            {active ? renderDocument(active.id) : <p className="workspace-pane-empty">Перетащи вкладку сюда</p>}
          </div>
        );
      })}
      {dropTarget?.split && (
        <div className="workspace-split-preview" style={{ left: partition + '%' }}>
          <span><Columns2 size={16} aria-hidden="true" />Открыть справа</span>
        </div>
      )}
      {split && (
        <div className="workspace-divider" tabIndex={0} role="separator" aria-orientation="vertical"
          aria-label="Ширина левой панели" aria-valuenow={dividerValue} aria-valuetext={dividerValue + '%'}
          aria-valuemin={minimum} aria-valuemax={maximum} title="Изменить ширину панелей"
          onPointerDown={startResize} onPointerMove={resize} onPointerUp={finishResize}
          onPointerCancel={finishResize} onLostPointerCapture={finishResize} onKeyDown={resizeKeys}
          onDoubleClick={() => onRatioChange(50)} />
      )}
    </section>
  );
}
