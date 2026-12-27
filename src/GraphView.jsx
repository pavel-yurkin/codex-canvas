import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Background, BaseEdge, Handle, Position, ReactFlow, useReactFlow, useStoreApi } from '@xyflow/react';
import { Folder, FolderTree, RotateCcw } from 'lucide-react';
import { canvasTint } from './canvas-colors.js';
import { folderGraphLayout, graphPositions } from './graph-layout.js';
import { roundedGraphPath, routeGraphEdges } from './graph-routing.js';
import './graph-view.css';

const labelByKind = {
  workspace: 'Доска',
  folder: 'Папка',
  file: 'Файл',
  chat: 'Чат',
  archive: 'Итог чата',
  sticky: 'Стикер',
  image: 'Изображение',
  markdown: 'Markdown',
};
const nodeWidth = 120;
const nodeHeight = 48;
const dotTrackHeight = 28;
const folderInset = 8;
const folderHeader = 52;
const folderNodeId = id => 'relationship-folder:' + id;

export const GRAPH_FIT_OPTIONS = {
  padding: { top: '62px', right: '22px', bottom: '138px', left: '22px' },
  maxZoom: 1.15,
};

function RelationshipNode({ data }) {
  return (
    <div className={`relationship-node relationship-node-${data.state}`}
      data-kind={data.kind} style={{ '--relationship-tint': data.tint }} title={data.title}>
      <Handle className="relationship-handle" id="in" type="target" position={Position.Left} isConnectable={false} />
      <Handle className="relationship-handle" id="out" type="source" position={Position.Right} isConnectable={false} />
      <span className="relationship-dot-track" aria-hidden="true">
        <span className="relationship-dot" style={{ '--relationship-dot-size': data.size + 'px' }} />
      </span>
      <span className="relationship-node-label">{data.title}</span>
    </div>
  );
}

function FolderGroup({ data }) {
  const { group, active, dimmed, onSelect } = data;
  const nested = group.path && group.path !== group.title;
  return (
    <div className={`relationship-folder${active ? ' relationship-folder-active' : ''}${dimmed ? ' relationship-folder-dim' : ''}`}
      style={{ '--relationship-tint': data.tint }}>
      <button className="relationship-folder-heading nopan" type="button" aria-pressed={active}
        aria-label={`Карточки папки: ${group.path || group.title}`} title={group.path || group.title}
        onClick={event => {
          event.stopPropagation();
          onSelect();
        }}>
        <Folder size={16} aria-hidden="true" />
        <span>
          <strong>{group.title}</strong>
          {nested && <small>{group.path}</small>}
        </span>
      </button>
    </div>
  );
}

const nodeTypes = { relationship: RelationshipNode, folderGroup: FolderGroup };

function RelationshipEdge({ id, sourceX, sourceY, targetX, targetY, data }) {
  const route = data?.route;
  const matches = route && Math.hypot(sourceX - route.first.x, sourceY - route.first.y) <= 2
    && Math.hypot(targetX - route.last.x, targetY - route.last.y) <= 2;
  // React Flow moves the endpoints during a drag. Use the saved detour once the
  // positions match again, so the path never trails behind its endpoints.
  return <BaseEdge id={id} style={{ '--relationship-tint': data?.tint }}
    path={matches ? route.path : `M ${sourceX},${sourceY} L ${targetX},${targetY}`} />;
}

const edgeTypes = { relationship: RelationshipEdge };

function readArrangement(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && typeof saved === 'object') return { grouped: saved.grouped ?? {}, free: saved.free ?? {} };
  } catch {
    // Graph positions remain usable when browser storage is unavailable.
  }
  return { grouped: {}, free: {} };
}

function customPosition(layout, id, parentId, fallback) {
  const saved = layout[id];
  return saved?.parentId === parentId && Number.isFinite(saved?.x) && Number.isFinite(saved?.y)
    ? { x: saved.x, y: saved.y }
    : fallback;
}

export default memo(function GraphView({ boardKey, nodes, edges, onOpen }) {
  const { fitView } = useReactFlow();
  const graphStore = useStoreApi();
  const storageKey = 'codex-canvas-graph-layout:' + boardKey;
  const [arrangement, setArrangement] = useState(() => readArrangement(storageKey));
  const [grouped, setGrouped] = useState(true);
  const [selection, setSelection] = useState(null);
  const refit = useRef(false);
  const layoutMode = grouped ? 'grouped' : 'free';
  const customLayout = arrangement[layoutMode];
  const { positions, groups, folderByCard, folderTints, links, neighbors } = useMemo(() => {
    const { positions, groups } = grouped
      ? folderGraphLayout(nodes, edges)
      : { positions: graphPositions(nodes, edges), groups: [] };
    const neighbors = new Map(Array.from(positions.keys(), id => [id, new Set()]));
    const folderByCard = new Map(groups.flatMap(group => group.cardIds.map(id => [id, group])));
    const folderTints = new Map(nodes.filter(node => node.kind === 'frame' && node.color)
      .map(node => [node.id, canvasTint(node.color)]));
    const links = edges.filter(edge => positions.has(edge.source) && positions.has(edge.target));
    for (const { source, target } of links) {
      neighbors.get(source).add(target);
      neighbors.get(target).add(source);
    }
    return { positions, groups, folderByCard, folderTints, links, neighbors };
  }, [nodes, edges, grouped]);

  const { folderPositions, cardPositions, detours } = useMemo(() => {
    const folderPositions = new Map(groups.map(group => [
      folderNodeId(group.id), customPosition(customLayout, folderNodeId(group.id), null, { x: group.x, y: group.y }),
    ]));
    const cardPositions = new Map();
    const cards = [];
    for (const [id, point] of positions) {
      const group = folderByCard.get(id);
      const parentId = group ? folderNodeId(group.id) : null;
      const position = customPosition(customLayout, id, parentId, {
        x: point.x - nodeWidth / 2 - (group?.x ?? 0),
        y: point.y - dotTrackHeight / 2 - (group?.y ?? 0),
      });
      if (group) {
        position.x = Math.min(group.width - folderInset - nodeWidth, Math.max(folderInset, position.x));
        position.y = Math.min(group.height - folderInset - nodeHeight, Math.max(folderHeader, position.y));
      }
      cardPositions.set(id, position);
      const folder = folderPositions.get(parentId);
      cards.push({ id, parentId, x: position.x + (folder?.x ?? 0), y: position.y + (folder?.y ?? 0),
        width: nodeWidth, height: nodeHeight });
    }
    const frames = groups.map(group => {
      const id = folderNodeId(group.id);
      return { id, ...folderPositions.get(id), width: group.width, height: group.height };
    });
    const detours = new Map();
    for (const [id, points] of routeGraphEdges(cards, frames, links, dotTrackHeight / 2)) {
      if (points.length > 2) detours.set(id, { first: points[0], last: points.at(-1), path: roundedGraphPath(points) });
    }
    return { folderPositions, cardPositions, detours };
  }, [positions, groups, folderByCard, links, customLayout]);

  useEffect(() => {
    if (!refit.current) return;
    const frame = requestAnimationFrame(() => {
      refit.current = false;
      fitView(GRAPH_FIT_OPTIONS);
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, grouped, arrangement]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(arrangement));
    } catch {
      // The current view retains the arrangement when storage is unavailable.
    }
  }, [arrangement, storageKey]);

  const activeId = selection?.kind === 'card' && positions.has(selection.id) ? selection.id : null;
  const activeGroup = selection?.kind === 'folder' ? groups.find(group => group.id === selection.id) : null;
  const selectedMembers = activeGroup ? new Set(activeGroup.cardIds) : null;
  const dimmed = activeId !== null || selectedMembers !== null;
  const folderNodes = groups.map(group => ({
    id: folderNodeId(group.id),
    type: 'folderGroup',
    position: folderPositions.get(folderNodeId(group.id)),
    width: group.width,
    height: group.height,
    zIndex: -1,
    focusable: false,
    dragHandle: '.relationship-folder-heading',
    style: { pointerEvents: 'none' },
    data: {
      group,
      tint: folderTints.get(group.id),
      active: activeGroup?.id === group.id,
      dimmed: Boolean(activeGroup && activeGroup.id !== group.id),
      onSelect: () => highlight('folder', group.id),
    },
  }));
  const cardNodes = nodes.filter(node => positions.has(node.id)).map(node => {
    const folder = folderByCard.get(node.id);
    const parentId = folder ? folderNodeId(folder.id) : null;
    const kind = node.archived && node.artifactPath ? 'archive' : node.kind;
    const active = node.id === activeId;
    const adjacent = neighbors.get(activeId)?.has(node.id);
    const member = selectedMembers?.has(node.id);
    const state = active ? 'active' : member ? 'member' : adjacent ? 'adjacent' : dimmed ? 'dim' : 'normal';
    return {
      id: node.id,
      type: 'relationship',
      position: cardPositions.get(node.id),
      parentId: parentId ?? undefined,
      extent: folder
        ? [[folderInset, folderHeader], [folder.width - folderInset, folder.height - folderInset]]
        : undefined,
      width: nodeWidth,
      height: nodeHeight,
      zIndex: active || member ? 4 : adjacent ? 3 : 2,
      ariaRole: 'button',
      ariaLabel: `${labelByKind[kind] ?? 'Карточка'}: ${node.title}`,
      domAttributes: { 'aria-pressed': active, 'aria-keyshortcuts': 'Enter Space' },
      data: {
        kind,
        title: node.title,
        tint: canvasTint(node.color),
        size: Math.min(26, 14 + neighbors.get(node.id).size * 3),
        state,
      },
    };
  });
  const relationshipEdges = links.map(edge => {
    const insideGroup = selectedMembers?.has(edge.source) && selectedMembers.has(edge.target);
    const touchesGroup = selectedMembers?.has(edge.source) || selectedMembers?.has(edge.target);
    const highlighted = insideGroup || edge.source === activeId || edge.target === activeId;
    const subdued = dimmed && !touchesGroup;
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: 'out',
      targetHandle: 'in',
      type: 'relationship',
      data: { route: detours.get(edge.id), tint: canvasTint(edge.color) },
      className: highlighted ? 'relationship-edge-active' : subdued ? 'relationship-edge-dim' : 'relationship-edge',
      zIndex: highlighted ? 1 : 0,
    };
  });
  const graphNodes = [...folderNodes, ...cardNodes];

  useLayoutEffect(() => {
    const { nodeLookup, setNodes } = graphStore.getState();
    setNodes(graphNodes.map(node => {
      const current = nodeLookup.get(node.id);
      return current?.dragging && current.parentId === node.parentId
        ? { ...node, position: current.position, dragging: true }
        : node;
    }));
  }, [graphStore, graphNodes]);

  function rememberPositions(changes) {
    const finished = changes.filter(change => change.type === 'position' && change.position && !change.dragging);
    if (!finished.length) return;
    const { nodeLookup } = graphStore.getState();
    setArrangement(current => ({
      ...current,
      [layoutMode]: {
        ...current[layoutMode],
        ...Object.fromEntries(finished.map(({ id, position }) => [
          id, { ...position, parentId: nodeLookup.get(id)?.parentId ?? null },
        ])),
      },
    }));
  }

  function resetArrangement() {
    refit.current = true;
    setArrangement(current => ({ ...current, [layoutMode]: {} }));
  }

  function highlight(kind, id) {
    setSelection(current => current?.kind === kind && current.id === id ? null : { kind, id });
  }

  function toggleGrouping() {
    refit.current = true;
    setSelection(null);
    setGrouped(current => !current);
  }

  function activate(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const node = event.target.closest('.react-flow__node-relationship[data-id]');
    if (!node) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Enter') onOpen(node.dataset.id);
    else highlight('card', node.dataset.id);
  }

  return (
    <section className="relationship-graph" aria-label="Граф связей" onKeyDownCapture={activate}>
      <ReactFlow id="relationship-flow" defaultNodes={graphNodes} edges={relationshipEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        fitView fitViewOptions={GRAPH_FIT_OPTIONS} colorMode="dark" minZoom={0.05} maxZoom={2.25}
        nodesConnectable={false} elementsSelectable={false} edgesFocusable={false}
        nodeDragThreshold={3} nodeClickDistance={3} panOnDrag={[0, 1, 2]} panOnScroll
        zoomOnPinch zoomActivationKeyCode={['Meta', 'Control']}
        connectOnClick={false} zoomOnDoubleClick={false} deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
        ariaLabelConfig={{ 'node.a11yDescription.default': 'Пробел подсвечивает связи. Enter открывает карточку на канвасе.' }}
        onNodesChange={rememberPositions}
        onNodeClick={(_, node) => {
          if (node.type === 'relationship') highlight('card', node.id);
        }}
        onNodeDoubleClick={(_, node) => {
          if (node.type === 'relationship') onOpen(node.id);
        }}
        onPaneClick={() => setSelection(null)}>
        <Background gap={32} size={0.8} color="var(--relationship-grid)" />
      </ReactFlow>
      <div className="relationship-tools">
        <button className="relationship-folder-toggle" type="button" aria-pressed={grouped} onClick={toggleGrouping}>
          <FolderTree size={16} aria-hidden="true" />
          По папкам
        </button>
        <button className="relationship-layout-reset" type="button" title="Сбросить раскладку"
          aria-label="Сбросить раскладку" disabled={!Object.keys(customLayout).length} onClick={resetArrangement}>
          <RotateCcw size={15} aria-hidden="true" />
        </button>
      </div>
      {!cardNodes.length && <p className="relationship-graph-empty">На доске пока нет карточек</p>}
    </section>
  );
});
