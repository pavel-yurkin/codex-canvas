// Points are [x0, y0, x1, y1, ...] in board coordinates. Keep immutable
// strokes separate from the current gesture so paths can be reused on zoom.
export function isBrush(kind) {
  return kind === 'pen' || kind === 'marker';
}

export function addPoint({ kind, points }, x, y, zoom, constrain = false) {
  if (isBrush(kind)) {
    if (points.length >= 40_000 || Math.hypot(x - points.at(-2), y - points.at(-1)) * zoom < 0.8) return;
    points.push(x, y);
    return;
  }
  if (constrain) {
    const dx = x - points[0];
    const dy = y - points[1];
    if (kind === 'rectangle' || kind === 'ellipse') {
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      x = points[0] + (dx < 0 ? -size : size);
      y = points[1] + (dy < 0 ? -size : size);
    } else {
      const step = Math.PI / 4;
      const angle = Math.round(Math.atan2(dy, dx) / step) * step;
      x = points[0] + Math.hypot(dx, dy) * Math.cos(angle);
      y = points[1] + Math.hypot(dx, dy) * Math.sin(angle);
    }
  }
  points[2] = Math.round(x * 100) / 100;
  points[3] = Math.round(y * 100) / 100;
}

const boundsCache = new WeakMap();
export function bounds(stroke) {
  let saved = boundsCache.get(stroke);
  if (!saved) {
    const { points, width, kind } = stroke;
    let left = points[0], right = left, top = points[1], bottom = top;
    for (let i = 2; i < points.length; i += 2) {
      left = Math.min(left, points[i]);
      right = Math.max(right, points[i]);
      top = Math.min(top, points[i + 1]);
      bottom = Math.max(bottom, points[i + 1]);
    }
    const pad = width / 2 + (kind === 'arrow' ? 8 + width * 2 : 0);
    saved = { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
    boundsCache.set(stroke, saved);
  }
  return saved;
}

function pathFor({ kind, points, width }) {
  const path = new Path2D();
  const [x, y, endX, endY] = points;
  if (kind === 'ellipse') {
    path.ellipse((x + endX) / 2, (y + endY) / 2, Math.abs(x - endX) / 2, Math.abs(y - endY) / 2, 0, 0, Math.PI * 2);
  } else if (kind === 'rectangle') {
    path.rect(x, y, endX - x, endY - y);
  } else if (isBrush(kind)) {
    path.moveTo(x, y);
    for (let i = 2; i < points.length - 2; i += 2) {
      path.quadraticCurveTo(points[i], points[i + 1],
        (points[i] + points[i + 2]) / 2, (points[i + 1] + points[i + 3]) / 2);
    }
    // A round line cap turns even a single tap into a visible dot.
    path.lineTo(points.at(-2), points.at(-1));
  } else {
    path.moveTo(x, y);
    path.lineTo(endX, endY);
    if (kind === 'arrow') {
      const angle = Math.atan2(endY - y, endX - x);
      const length = Math.min(8 + width * 2, Math.hypot(endX - x, endY - y) * 0.55);
      for (const a of [angle - 0.54, angle + 0.54]) {
        path.moveTo(endX, endY);
        path.lineTo(endX - length * Math.cos(a), endY - length * Math.sin(a));
      }
    }
  }
  return path;
}

const paths = new WeakMap();
function cachedPath(stroke) {
  if (!paths.has(stroke)) paths.set(stroke, pathFor(stroke));
  return paths.get(stroke);
}

export function render(canvas, transform, strokes, draft, erased) {
  const [x, y, zoom] = transform;
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height) return;
  const scale = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(12e6 / (width * height)));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.resetTransform();
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(scale * zoom, 0, 0, scale * zoom, scale * x, scale * y);
  ctx.lineJoin = ctx.lineCap = 'round';
  function paint(stroke, path) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.globalAlpha = stroke.kind === 'marker' ? 0.38 : 1;
    ctx.stroke(path);
  }
  for (const stroke of strokes) {
    const box = bounds(stroke);
    if (erased?.has(stroke.id) || box.left * zoom + x > width || box.right * zoom + x < 0
      || box.top * zoom + y > height || box.bottom * zoom + y < 0) continue;
    paint(stroke, cachedPath(stroke));
  }
  if (draft) paint(draft, pathFor(draft));
}

// A fast swipe can span hundreds of pixels between pointer events. Test the
// segment against candidate paths at intervals smaller than the eraser radius.
export function erase(ctx, strokes, erased, from, to, zoom) {
  const radius = 8 / zoom;
  const dx = to.x - from.x, dy = to.y - from.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / radius));
  const size = erased.size;
  ctx.resetTransform();
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const stroke of strokes) {
    if (erased.has(stroke.id)) continue;
    const box = bounds(stroke);
    if (box.left > Math.max(from.x, to.x) + radius || box.right < Math.min(from.x, to.x) - radius
      || box.top > Math.max(from.y, to.y) + radius || box.bottom < Math.min(from.y, to.y) - radius) continue;
    const path = cachedPath(stroke);
    ctx.lineWidth = stroke.width + radius * 2;
    for (let i = 1; i <= steps; i++) {
      if (ctx.isPointInStroke(path, from.x + dx * i / steps, from.y + dy * i / steps)) {
        erased.add(stroke.id);
        break;
      }
    }
  }
  return erased.size !== size;
}

// Keep at most one write in flight. Gestures made during a request collapse
// into the next diff. Keep unacknowledged IDs across retries, even when an
// undo changes an addition to a deletion while offline.
export function createDrawingWriter(write) {
  let saved = [], latest = saved, pending = null;
  const dirtyIds = new Set();
  async function send() {
    while (saved !== latest || dirtyIds.size) {
      const current = latest;
      const before = new Set(saved.map(item => item.id));
      for (const stroke of current) {
        if (!before.delete(stroke.id)) dirtyIds.add(stroke.id);
      }
      for (const id of before) dirtyIds.add(id);
      if (dirtyIds.size) {
        const remove = new Set(dirtyIds);
        const add = current.filter(stroke => remove.delete(stroke.id));
        await write({ add, remove: [...remove] });
        dirtyIds.clear();
      }
      saved = current;
    }
  }
  return {
    load(strokes) { latest = saved = strokes; },
    set(strokes) { latest = strokes; },
    dirty() { return saved !== latest || dirtyIds.size > 0; },
    flush() {
      pending ??= send().finally(() => { pending = null; });
      return pending;
    },
  };
}
