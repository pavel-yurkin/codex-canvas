import { useStore } from '@xyflow/react';

export default function useCardPreview({ node, previewsReady }, selected) {
  return useStore(state => {
    if (!previewsReady) return false;
    const [panX, panY, zoom] = state.transform;
    if (zoom < .32 && !selected) return false;
    const pos = state.nodeLookup.get(node.id)?.internals.positionAbsolute;
    if (!pos) return false;
    const x = pos.x * zoom + panX;
    const y = pos.y * zoom + panY;
    return x < state.width && x + node.width * zoom > 0 && y < state.height && y + node.height * zoom > 0;
  });
}
