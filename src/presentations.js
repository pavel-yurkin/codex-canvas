export const presentationSize = { width: 368, height: 282 };
export const maxPresentationBytes = 64 * 1024 * 1024;
export const presentationFormats = ['.pptx', '.ppt', '.odp', '.pdf'];

export function presentationExtension(path) {
  if (typeof path !== 'string') return '';
  const dot = path.lastIndexOf('.');
  if (dot === -1) return '';
  const ext = path.slice(dot).toLowerCase();
  return presentationFormats.includes(ext) ? ext : '';
}

export function isPresentation(node) {
  return node?.kind === 'file' && Boolean(presentationExtension(node.path));
}
