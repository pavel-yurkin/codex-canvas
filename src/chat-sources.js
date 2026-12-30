// Both the editor's pre-send flush and the server's context reader must use
// exactly the same ordered set of sources, including cards in linked frames.
export const maxSources = 12;

export function linkedSources({ nodes, edges }, chatId) {
  const byId = new Map();
  const children = new Map();
  for (const node of nodes) {
    if (node.hidden) continue;
    byId.set(node.id, node);
    if (!node.parentId) continue;
    if (!children.has(node.parentId)) children.set(node.parentId, []);
    children.get(node.parentId).push(node.id);
  }

  const queue = [];
  const seen = new Set([chatId]);
  function enqueue(id) {
    const node = byId.get(id);
    if (node && node.kind !== 'workspace' && !seen.has(id)) {
      seen.add(id);
      queue.push(node);
    }
  }
  for (const edge of edges) {
    if (edge.target === chatId) enqueue(edge.source);
  }
  for (let index = 0; index < queue.length && index < maxSources; index++) {
    const node = queue[index];
    if (node.kind === 'frame' && !node.imported) children.get(node.id)?.forEach(enqueue);
  }
  return { nodes: queue.slice(0, maxSources), truncated: queue.length > maxSources, byId, children };
}
