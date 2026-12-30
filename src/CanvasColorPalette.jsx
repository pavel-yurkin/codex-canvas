import { useLayoutEffect, useRef, useState } from 'react';
import { getNodesBounds, useStore } from '@xyflow/react';
import { Ban, Check, EyeOff, Trash2 } from 'lucide-react';
import { planCardRemoval } from './canvas-removal.js';
import { canvasColors, canvasTint, isCanvasColor } from './canvas-colors.js';
import './canvas-colors.css';

const choices = [{ value: null, label: 'По умолчанию' }, ...canvasColors];

export function colorLabel(value) {
  return choices.find(choice => choice.value === (value ?? null))?.label ?? value;
}

export function CanvasColorPalette({ items, edge, onChange, menu = false }) {
  const first = items[0].color ?? null;
  const color = items.every(item => (item.color ?? null) === first) ? first : undefined;
  const custom = isCanvasColor(color) && color.startsWith('#');
  const label = edge ? 'Цвет связи' : items.length > 1 ? 'Цвет выделенных элементов'
    : items[0].kind === 'frame' ? 'Цвет рамки' : items[0].kind === 'sticky' ? 'Цвет стикера' : 'Цвет карточки';
  const [hex, setHex] = useState(null);
  const input = useRef(null);
  const toggle = useRef(null);
  const valid = isCanvasColor(hex) && hex.startsWith('#');
  const editing = hex !== null;

  useLayoutEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  function choose(value) {
    setHex(null);
    onChange(value);
  }

  function navigate(event) {
    if (event.key === 'Escape' && editing) {
      event.preventDefault();
      event.stopPropagation();
      setHex(null);
      toggle.current.focus({ preventScroll: true });
      return;
    }
    const row = event.target.closest('.canvas-swatches');
    if (!row) {
      event.stopPropagation();
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ...(!menu && { ArrowUp: -1, ArrowDown: 1 }) }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = [...row.querySelectorAll('button')];
    const index = buttons.indexOf(event.target);
    buttons[(index + step + buttons.length) % buttons.length].focus({ preventScroll: true });
  }

  return (
    <div className="canvas-palette" role="group" aria-label={label} onKeyDown={navigate}>
      {menu && <div className="canvas-palette-label">{label}{items.length > 1 && ` · ${items.length}`}</div>}
      <div className="canvas-swatches">
        {choices.map(({ value, hex, label }) => (
          <button type="button" className="canvas-swatch" key={value ?? 'default'} title={label} aria-label={label}
            {...(menu ? { role: 'menuitemradio', 'aria-checked': value === color } : { 'aria-pressed': value === color })}
            onClick={() => choose(value)}>
            {hex ? <span style={{ backgroundColor: hex }}>
              {value === color && <Check size={13} strokeWidth={3} aria-hidden="true" />}
            </span> : <Ban size={18} aria-hidden="true" />}
          </button>
        ))}
        <button type="button" ref={toggle} className="canvas-swatch custom-swatch" role={menu ? 'menuitem' : undefined}
          title={custom ? `Свой цвет · ${color}` : 'Свой цвет'} aria-label="Свой цвет"
          aria-expanded={editing} data-active={custom}
          onClick={() => setHex(editing ? null : canvasTint(color) ?? '#6799ff')}>
          <span style={{ '--custom-swatch': custom ? color : undefined }} />
        </button>
      </div>
      {editing && (
        <form className="canvas-custom-color" onSubmit={event => {
          event.preventDefault();
          if (valid) choose(hex);
        }}>
          <input type="color" aria-label="Выбрать цвет" title="Выбрать цвет" value={valid ? hex : '#6799ff'}
            onChange={event => setHex(event.target.value)} />
          <input type="text" ref={input} aria-label="HEX-код цвета" placeholder="#RRGGBB" value={hex}
            spellCheck={false} aria-invalid={!valid} maxLength={7} onChange={event => {
              const next = event.target.value.trim();
              setHex(next && !next.startsWith('#') ? '#' + next : next);
            }} />
          <button type="submit" className="icon-btn" title="Применить цвет" aria-label="Применить цвет" disabled={!valid}>
            <Check size={17} aria-hidden="true" />
          </button>
        </form>
      )}
    </div>
  );
}

// Follow the selection at a constant screen size, including inside nested frames.
export function SelectionColors({ items, edgePoint, onChange, onRemove, minimap, footer }) {
  const palette = useRef(null);
  const removal = onRemove && planCardRemoval(items);
  const RemovalIcon = removal?.deleting ? Trash2 : EyeOff;
  const [size, setSize] = useState({ width: 238, height: 40, floor: 84 });
  const anchor = useStore(({ nodeLookup, transform, userSelectionActive, width, height }) => {
    if (userSelectionActive || items.some(item => nodeLookup.get(item.id)?.dragging)) return null;
    const [panX, panY, zoom] = transform;
    const box = edgePoint ?? getNodesBounds(items, { nodeLookup });
    const left = panX + box.x * zoom;
    const right = left + (box.width ?? 0) * zoom;
    const top = panY + box.y * zoom;
    const bottom = top + (box.height ?? 0) * zoom;
    if (right < 0 || left > width || bottom < 0 || top > height) return null;
    const maxY = height - size.floor - size.height;
    const above = top - size.height - 12;
    const below = bottom + 12;
    // Keep the palette on the same side when the HEX field opens.
    const y = Math.max(6, Math.min(top < 56 && below <= maxY ? below : above, maxY));
    // The mini-map occupies 174 × 116 plus its margin in the top right.
    const avoidMap = minimap && y < 140;
    const shiftLeft = avoidMap && width > size.width + 204;
    const maxX = width - size.width - (shiftLeft ? 198 : 6);
    const x = Math.max(6, Math.min((left + right - size.width) / 2, maxX));
    return { left: x, top: avoidMap && !shiftLeft && maxY >= 140 ? 140 : y };
  }, (a, b) => a?.left === b?.left && a?.top === b?.top);

  useLayoutEffect(() => {
    const element = palette.current;
    const dock = footer.current;
    if (!element || !dock) return;
    const measure = () => setSize({ width: element.offsetWidth, height: element.offsetHeight, floor: dock.offsetHeight + 24 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [footer]);

  return (
    <div ref={palette} className="canvas-selection-colors" style={anchor ?? { visibility: 'hidden' }}>
      <CanvasColorPalette items={items} edge={Boolean(edgePoint)} onChange={onChange} />
      {onRemove && <button type="button" className="icon-btn selection-remove" title={removal.label + '… (Delete)'}
        aria-label={removal.label + '…'} onClick={onRemove}><RemovalIcon size={16} aria-hidden="true" /></button>}
    </div>
  );
}
