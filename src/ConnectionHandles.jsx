import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

export default memo(function ConnectionHandles({ frame = false }) {
  return <>
    <Handle type="source" position={Position.Left} id="left" className={frame ? 'frame-link-handle' : ''} />
    <Handle type="source" position={Position.Right} id="right" className={frame ? 'frame-link-handle' : ''} />
    <Handle type="source" position={Position.Top} id="top" />
    <Handle type="source" position={Position.Bottom} id="bottom" />
  </>;
});
