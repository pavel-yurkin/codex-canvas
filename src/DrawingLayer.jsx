import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getViewportForBounds, useReactFlow, useStore, useStoreApi } from '@xyflow/react';
import {
  ArrowUpRight, Circle, Eraser, Highlighter, Minus, Pencil, Redo2, RotateCw, Square, Undo2, X,
} from 'lucide-react';
import { api } from './board.js';
import { readViewState, saveViewState } from './view-state.js';
import { addPoint, bounds, createDrawingWriter, erase, isBrush, render } from './drawing.js';
import './drawing.css';

const tools = [
  ['pen', 'Перо', 'B', Pencil],
  ['marker', 'Маркер', 'I', Highlighter],
  ['rectangle', 'Прямоугольник', 'R', Square],
  ['ellipse', 'Эллипс', 'O', Circle],
  ['line', 'Линия', 'D', Minus],
  ['arrow', 'Стрелка', 'A', ArrowUpRight],
  ['eraser', 'Ластик', 'E', Eraser],
];
const colors = [
  ['#f4f6fd', 'Белый'], ['#ff8294', 'Розовый'], ['#ffd367', 'Жёлтый'],
  ['#63e6a3', 'Зелёный'], ['#70beff', 'Голубой'], ['#c5a1ff', 'Сиреневый'],
];
const widths = [2, 4, 8];

function readBrush() {
  const saved = readViewState('drawing', 'brush');
  return {
    tool: tools.find(([id]) => id === saved?.tool && id !== 'eraser')?.[0] ?? 'pen',
    color: colors.find(([value]) => value === saved?.color)?.[0] ?? colors[0][0],
    width: widths.includes(saved?.width) ? saved.width : 4,
  };
}

function Button({ label, shortcut, icon: Icon, children, ...props }) {
  return (
    <button type="button" className="icon-btn" title={shortcut ? label + ' (' + shortcut + ')' : label}
      aria-label={label} aria-keyshortcuts={shortcut} {...props}>
      {Icon ? <Icon size={17} aria-hidden="true" /> : children}
    </button>
  );
}

export default function DrawingLayer({ initial, autoFit = true, active, panning, focused, onClose, ref }) {
  const flow = useReactFlow();
  const store = useStoreApi();
  // Portal inside the zoom pane so the normal wheel, pinch and middle-button
  // handlers still run. The two canvases never intercept clicks in select mode.
  const container = useStore(state => state.domNode);
  const renderer = container?.querySelector('.react-flow__renderer');
  const base = useRef(null);
  const overlay = useRef(null);
  const gesture = useRef(null);
  const frame = useRef(0);
  const [brush] = useState(readBrush);
  const [tool, setTool] = useState(brush.tool);
  const [color, setColor] = useState(brush.color);
  const [width, setWidth] = useState(brush.width);
  useEffect(() => {
    if (!active || tool === 'eraser') return;
    saveViewState('drawing', 'brush', { tool, color, width });
  }, [active, tool, color, width]);
  const [loaded, setLoaded] = useState(!initial);
  const [error, setError] = useState('');
  const [writer] = useState(() => createDrawingWriter(patch => api('/drawing', 'PATCH', patch)));
  const [history] = useState(() => ({ past: [], strokes: [], future: [] }));
  const [count, setCount] = useState(0);
  const visible = active || count > 0;
  const undoable = history.past.length > 0;
  const redoable = history.future.length > 0;

  const paint = useCallback((all = true) => {
    const { transform } = store.getState();
    const drag = gesture.current;
    if (all && base.current) render(base.current, transform, history.strokes, null, drag?.erased);
    if (overlay.current) render(overlay.current, transform, [], drag?.stroke);
  }, [store, history]);

  const fit = useCallback((duration = 260) => {
    if (!history.strokes.length) return false;
    const { width, height, minZoom, domNode } = store.getState();
    const nodes = flow.getNodes();
    const box = nodes.length ? flow.getNodesBounds(nodes) : null;
    let left = box?.x ?? Infinity, top = box?.y ?? Infinity;
    let right = box ? box.x + box.width : -Infinity, bottom = box ? box.y + box.height : -Infinity;
    for (const stroke of history.strokes) {
      const b = bounds(stroke);
      left = Math.min(left, b.left);
      top = Math.min(top, b.top);
      right = Math.max(right, b.right);
      bottom = Math.max(bottom, b.bottom);
    }
    const footer = domNode?.parentElement.querySelector('.canvas-foot')?.offsetHeight ?? 60;
    const dock = domNode?.querySelector('.drawing-dock')?.offsetHeight ?? 0;
    const viewport = getViewportForBounds(
      { x: left, y: top, width: right - left, height: bottom - top }, width, height, minZoom, 1,
      { x: 0.08, top: dock + 36 + 'px', bottom: footer + 36 + 'px' },
    );
    flow.setViewport(viewport, { duration });
    return true;
  }, [flow, history, store]);

  useImperativeHandle(ref, () => ({ flush: writer.flush, fit }), [writer, fit]);

  async function load() {
    setError('');
    try {
      const { strokes } = await api('/drawing');
      history.strokes = strokes;
      writer.load(strokes);
      setCount(strokes.length);
      setLoaded(true);
    } catch (reason) {
      setError(reason.message);
    }
  }
  useEffect(() => { if (initial) load(); }, [initial]);

  useLayoutEffect(() => {
    if (!autoFit || !renderer || !loaded || !history.strokes.length || flow.getNodes().length) return;
    fit(0);
  }, [autoFit, loaded, renderer]);

  useLayoutEffect(() => {
    if (!renderer || !visible) return;
    paint();
    const unsubscribe = store.subscribe((state, last) => {
      if (state.transform !== last.transform || state.width !== last.width || state.height !== last.height) paint();
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      gesture.current = null;
    };
  }, [active, renderer, visible, store, paint, loaded]);

  useEffect(() => {
    if (active && focused) overlay.current?.focus({ preventScroll: true });
  }, [active, focused]);

  useEffect(() => {
    function warn(event) {
      if (writer.dirty()) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [writer]);

  function save() {
    writer.flush().then(() => setError(''), reason => setError(reason.message));
  }
  function change(strokes, direction = 'edit') {
    if (direction === 'undo') history.future.push(history.strokes);
    else {
      history.past.push(history.strokes);
      if (history.past.length > 60) history.past.shift();
    }
    if (direction === 'edit') history.future.length = 0;
    history.strokes = strokes;
    setCount(strokes.length);
    paint();
    writer.set(strokes);
    save();
  }
  function undo() {
    if (!gesture.current && history.past.length) change(history.past.pop(), 'undo');
  }
  function redo() {
    if (!gesture.current && history.future.length) change(history.future.pop(), 'redo');
  }
  useEffect(() => {
    if (!active || !focused) return;
    function keys(event) {
      if (event.isComposing || event.defaultPrevented || event.altKey
        || event.target.closest?.('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      if (event.metaKey || event.ctrlKey) {
        if (event.code !== 'KeyZ' && event.code !== 'KeyY') return;
        event.preventDefault();
        if (event.shiftKey || event.code === 'KeyY') redo();
        else undo();
        return;
      }
      const next = tools.find(item => event.code === 'Key' + item[2]);
      if (next) {
        event.preventDefault();
        setTool(next[0]);
      } else if (['BracketLeft', 'BracketRight'].includes(event.code)) {
        event.preventDefault();
        const step = event.code === 'BracketLeft' ? -1 : 1;
        setWidth(value => widths[widths.indexOf(value) + step] ?? value);
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [active, focused, history, paint, writer]);

  function position(event, rect) {
    const [x, y, zoom] = store.getState().transform;
    return {
      x: Math.round((event.clientX - rect.left - x) / zoom * 100) / 100,
      y: Math.round((event.clientY - rect.top - y) / zoom * 100) / 100,
      zoom,
    };
  }
  function start(event) {
    if (panning || !loaded || gesture.current || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect();
    const point = position(event, rect);
    const { x, y } = point;
    gesture.current = {
      pointer: event.pointerId, rect, point,
      ...(tool === 'eraser' ? { erased: new Set() } : {
        stroke: {
          id: crypto.randomUUID(), kind: tool, at: Date.now(), color,
          width: tool === 'marker' ? width * 5 : width, points: isBrush(tool) ? [x, y] : [x, y, x, y],
        },
      }),
    };
    move(event);
  }
  function move(event) {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const batch = event.nativeEvent.getCoalescedEvents?.();
    let changed = false;
    for (const sample of batch?.length ? batch : [event]) {
      const next = position(sample, drag.rect);
      if (drag.erased) {
        if (erase(overlay.current.getContext('2d'), history.strokes, drag.erased, drag.point, next, next.zoom)) changed = true;
      } else {
        addPoint(drag.stroke, next.x, next.y, next.zoom, event.shiftKey);
        changed = true;
      }
      drag.point = next;
    }
    if (changed && !frame.current) {
      frame.current = requestAnimationFrame(() => { frame.current = 0; paint(Boolean(gesture.current?.erased)); });
    }
  }
  function finish(event) {
    const drag = gesture.current;
    if (drag?.pointer !== event.pointerId) return;
    if (event.type === 'pointerup') move(event);
    gesture.current = null;
    if (event.type !== 'pointerup') return paint();
    if (drag.erased) {
      if (drag.erased.size) change(history.strokes.filter(item => !drag.erased.has(item.id)));
      return;
    }
    const { points, kind } = drag.stroke;
    if (!isBrush(kind) && points[0] === points[2] && points[1] === points[3]) return paint(false);
    change([...history.strokes, drag.stroke]);
  }

  return <>
    {renderer && visible && createPortal(<>
      <canvas className="drawing-layer" data-count={count} ref={base} aria-label="Рисунок на доске" />
      {active && <canvas className="drawing-layer drawing-input" data-tool={tool}
        data-enabled={loaded && !panning} aria-label="Рисование" ref={overlay} tabIndex={-1}
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
        onLostPointerCapture={finish} onContextMenu={event => event.preventDefault()} />}
    </>, renderer)}
    {active && (
      <div className="drawing-dock" role="group" aria-label="Инструменты рисования"
        onMouseDown={event => event.preventDefault()}>
        <div>
          {tools.map(([id, label, key, icon]) => (
            <Button key={id} icon={icon} label={label} shortcut={key} aria-pressed={tool === id} onClick={() => setTool(id)} />
          ))}
        </div>
        <div>
          {colors.map(([value, name]) => (
            <Button key={value} label={name} aria-pressed={color === value}
              onClick={() => { setColor(value); if (tool === 'eraser') setTool('pen'); }}>
              <span className="drawing-swatch" style={{ background: value }} />
            </Button>
          ))}
        </div>
        <div>
          {widths.map(value => (
            <Button key={value} label={'Толщина ' + value} aria-pressed={width === value}
              onClick={() => { setWidth(value); if (tool === 'eraser') setTool('pen'); }}>
              <span className="drawing-size" style={{ width: value + 1, height: value + 1 }} />
            </Button>
          ))}
        </div>
        <div>
          <Button icon={Undo2} label="Отменить штрих" shortcut="Control+Z Meta+Z" disabled={!undoable} onClick={undo} />
          <Button icon={Redo2} label="Вернуть штрих" shortcut="Control+Shift+Z Meta+Shift+Z" disabled={!redoable} onClick={redo} />
          <Button icon={X} label="Закончить рисование" shortcut="Escape" onClick={onClose} />
        </div>
      </div>
    )}
    {error && <div className="drawing-error" role="alert">
      {loaded ? 'Рисунок не сохранён. ' : 'Рисунок не загружен. '}{error}
      <Button icon={RotateCw} label="Повторить" onClick={loaded ? save : load} />
    </div>}
  </>;
}
