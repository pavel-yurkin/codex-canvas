import { useLayoutEffect, useRef } from 'react';
import { useStoreApi } from '@xyflow/react';
import './canvas-titles.css';

const overviewZoom = 0.55;

export function CanvasTitleZoom() {
  const marker = useRef(null);
  const flow = useStoreApi();
  useLayoutEffect(() => {
    const canvas = marker.current?.closest('.board-flow');
    if (!canvas) return;
    let previous;
    function update({ transform: [, , zoom] }) {
      if (!Number.isFinite(zoom) || zoom <= 0 || zoom === previous) return;
      previous = zoom;
      canvas.style.setProperty('--canvas-title-scale', String(1 / zoom));
      canvas.toggleAttribute('data-title-overview', zoom < overviewZoom);
    }
    update(flow.getState());
    return flow.subscribe(update);
  }, [flow]);
  return <span ref={marker} hidden />;
}

export function CanvasTitleBadge({ title, size }) {
  return <span className="canvas-title-badge" aria-hidden="true" title={title}
    style={size ? { '--canvas-title-size': size + 'px' } : undefined}>
    <span data-canvas-overview-title>{title}</span>
  </span>;
}
