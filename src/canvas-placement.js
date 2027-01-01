export function canMoveCanvasCard(node) {
  if (!node || node.kind === 'workspace') return false;
  return !node.imported || Boolean(node.path && ['markdown', 'image', 'file'].includes(node.kind));
}
