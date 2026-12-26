// JSON Canvas stores presets as string IDs and custom colors as six-digit hex.
export const canvasColors = [
  { value: '1', label: 'Красный', hex: '#fb9299' },
  { value: '2', label: 'Оранжевый', hex: '#ffb77a' },
  { value: '3', label: 'Жёлтый', hex: '#f3d577' },
  { value: '4', label: 'Зелёный', hex: '#81df97' },
  { value: '5', label: 'Бирюзовый', hex: '#77dad5' },
  { value: '6', label: 'Фиолетовый', hex: '#c9acf5' },
];

const presets = new Map(canvasColors.map(({ value, hex }) => [value, hex]));

export function isCanvasColor(value) {
  return typeof value === 'string' && (presets.has(value) || /^#[0-9a-f]{6}$/i.test(value));
}

export function canvasTint(value) {
  return isCanvasColor(value) ? presets.get(value) ?? value : undefined;
}

// Keep thin strokes visible on dark canvases without changing the saved color.
export function canvasStroke(value) {
  const hex = canvasTint(value);
  if (!hex || presets.has(value)) return hex;
  const rgb = hex.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  const brightness = rgb[0] * 0.21 + rgb[1] * 0.72 + rgb[2] * 0.07;
  if (brightness >= 110) return hex;
  const mix = (110 - brightness) / (255 - brightness);
  return '#' + rgb.map(channel => Math.round(channel + (255 - channel) * mix).toString(16).padStart(2, '0')).join('');
}
