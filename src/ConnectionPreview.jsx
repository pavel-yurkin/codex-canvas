import { useLayoutEffect, useRef } from 'react';
import { useStoreApi } from '@xyflow/react';

// The two-click tool previews a connection just like a handle drag. Pointer
// movements update a single SVG line without rerendering any cards.
export default function ConnectionPreview({ source }) {
  const store = useStoreApi();
  const line = useRef(null);
  useLayoutEffect(() => {
    const { domNode } = store.getState();
    if (!domNode) return;
    let last;
    const element = line.current;
    function hide() {
      element.style.visibility = 'hidden';
      last = null;
    }
    function preview(event) {
      const { transform: [tx, ty, zoom], nodeLookup, connection } = store.getState();
      const node = nodeLookup.get(source);
      if (!node || connection.inProgress) return hide();
      last = event;
      const rect = domNode.getBoundingClientRect();
      const point = node.internals.positionAbsolute;
      const w = node.measured.width * zoom / 2;
      const h = node.measured.height * zoom / 2;
      const x = tx + point.x * zoom + w;
      const y = ty + point.y * zoom + h;
      const dx = event.clientX - rect.left - x;
      const dy = event.clientY - rect.top - y;
      const distance = Math.max(Math.abs(dx) / w, Math.abs(dy) / h);
      if (distance <= 1) return hide();
      element.setAttribute('x1', x + dx / distance);
      element.setAttribute('y1', y + dy / distance);
      element.setAttribute('x2', x + dx);
      element.setAttribute('y2', y + dy);
      element.style.visibility = 'visible';
    }
    const unsubscribe = store.subscribe((state, before) => {
      if (last && state.transform !== before.transform) preview(last);
    });
    domNode.addEventListener('pointermove', preview);
    domNode.addEventListener('pointerleave', hide);
    return () => {
      unsubscribe();
      domNode.removeEventListener('pointermove', preview);
      domNode.removeEventListener('pointerleave', hide);
    };
  }, [source, store]);
  return <svg className="connection-preview" aria-hidden="true">
    <line ref={line} visibility="hidden" stroke="var(--accent)" strokeWidth="2" strokeDasharray="6 4" />
  </svg>;
}
