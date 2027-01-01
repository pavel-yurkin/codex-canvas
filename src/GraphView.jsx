import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Background, NodeToolbar, ReactFlow, useReactFlow, useStore, useStoreApi, ViewportPortal } from '@xyflow/react';
import { Folder, FolderTree, RotateCcw } from 'lucide-react';
import { canvasTint } from './canvas-colors.js';
import { folderGraphLayout, graphPositions } from './graph-layout.js';
import { graphDetours } from './graph-routing.js';
import { graphPaths } from './graph-paths.js';
import { useViewportSession } from './viewport-session.js';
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
// React Flow subscribes every node to its store. Keep configuration stable
// so selecting a card does not publish unrelated changes to all of them.
const panButtons = [0, 1, 2];
const zoomKeys = ['Meta', 'Control'];
const ariaLabels = { 'node.a11yDescription.default': 'Пробел подсвечивает связи. Enter открывает карточку на канвасе.' };

const GRAPH_FIT_OPTIONS = {
  padding: { top: '62px', right: '22px', bottom: '138px', left: '22px' },
  maxZoom: 1.15,
};

function RelationshipNode({ data }) {
  return (
    <div className={`relationship-node relationship-node-${data.state}`}
      data-kind={data.kind} style={{ '--relationship-tint': data.tint }} title={data.title}>
      <span className="relationship-dot-track" aria-hidden="true">
        <span className="relationship-dot" style={{ '--relationship-dot-size': data.size + 'px' }} />
      </span>
      <span className="relationship-node-label">{data.title}</span>
      {data.state === 'active' && (
        <NodeToolbar isVisible className="relationship-selected-label" offset={6} aria-hidden="true">
          {data.title}
        </NodeToolbar>
      )}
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

// React Flow can change a node's measurements and absolute coordinates
// without changing the label, tint or selection rendered inside it.
const sameData = (previous, next) => previous.data === next.data;
const nodeTypes = { relationship: memo(RelationshipNode, sameData), folderGroup: memo(FolderGroup, sameData) };

function useDetours(geometry) {
  const [result, setResult] = useState(null);
  const inline = geometry.links.length < 80 || typeof Worker === 'undefined';
  const immediate = useMemo(() => inline ? graphDetours(geometry) : null, [geometry, inline]);
  useEffect(() => {
    if (inline) return;
    let worker;
    function finish(detours) {
      worker?.terminate();
      setResult({ geometry, detours });
    }
    const fallback = () => finish(graphDetours(geometry));
    try {
      worker = new Worker(new URL('./graph-routing.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = event => finish(event.data);
      worker.onerror = fallback;
      worker.postMessage(geometry);
    } catch {
      fallback();
    }
    return () => worker?.terminate();
  }, [geometry, inline]);
  return inline ? immediate : result?.geometry === geometry ? result.detours : null;
}

function GraphConnections({ geometry, activeId, members }) {
  const detours = useDetours(geometry);
  const graphStore = useStoreApi();
  // Pan and zoom are handled by the enclosing viewport transform. Only a
  // change to the actual nodes (including dragging a folder) moves endpoints.
  const nodes = useStore(state => state.nodes);
  const points = useMemo(() => {
    const { nodeLookup } = graphStore.getState();
    const points = new Map();
    for (const node of nodes) {
      if (node.type !== 'relationship') continue;
      const position = nodeLookup.get(node.id)?.internals.positionAbsolute;
      if (position) points.set(node.id, { x: position.x + nodeWidth / 2, y: position.y + dotTrackHeight / 2 });
    }
    return points;
  }, [graphStore, nodes]);
  const paths = graphPaths(geometry.links, points, detours, activeId, members);
  return (
    <ViewportPortal>
      <svg className="relationship-lines" aria-hidden="true">
        {paths.map(({ key, className, tint, path }) => (
          <g key={key} className={className}>
            <path className="react-flow__edge-path" style={{ '--relationship-tint': tint }} d={path} />
          </g>
        ))}
      </svg>
    </ViewportPortal>
  );
}

// The note index is refreshed on focus and when the graph opens. If no
// visible properties changed we can keep the layout and its existing routes.
function sameGraph(previous, next) {
  if (previous.boardKey !== next.boardKey || previous.onOpen !== next.onOpen || previous.loading !== next.loading
    || previous.nodes.length !== next.nodes.length || previous.edges.length !== next.edges.length) return false;
  return previous.nodes.every((node, i) => {
    const other = next.nodes[i];
    return node === other || (node.id === other.id && node.kind === other.kind && node.parentId === other.parentId
      && node.title === other.title && node.color === other.color && node.archived === other.archived
      && node.artifactPath === other.artifactPath);
  }) && previous.edges.every((edge, i) => {
    const other = next.edges[i];
    return edge === other || (edge.id === other.id && edge.source === other.source
      && edge.target === other.target && edge.color === other.color);
  });
}

function readArrangement(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && typeof saved === 'object') {
      return { grouped: saved.grouped ?? {}, free: saved.free ?? {}, mode: saved.mode === 'free' ? 'free' : 'grouped' };
    }
  } catch {
    // Graph positions remain usable when browser storage is unavailable.
  }
  return { grouped: {}, free: {}, mode: 'grouped' };
}

function customPosition(layout, id, parentId, fallback) {
  const saved = layout[id];
  return saved?.parentId === parentId && Number.isFinite(saved?.x) && Number.isFinite(saved?.y)
    ? { x: saved.x, y: saved.y }
    : fallback;
}

export default memo(function GraphView({ ref, boardKey, nodes, edges, loading, onOpen }) {
  const { fitView, setViewport } = useReactFlow();
  useImperativeHandle(ref, () => ({
    fit: () => fitView({ ...GRAPH_FIT_OPTIONS, duration: 260 }),
  }), [fitView]);
  const graphStore = useStoreApi();
  const storageKey = 'codex-canvas-graph-layout:' + boardKey;
  const [arrangement, setArrangement] = useState(() => readArrangement(storageKey));
  const layoutMode = arrangement.mode;
  const grouped = layoutMode === 'grouped';
  const viewport = useViewportSession('orbiwise-graph-viewport:' + layoutMode + ':' + boardKey);
  const waiting = loading && !viewport.defaultViewport;
  const [selection, setSelection] = useState(null);
  const refit = useRef(null);
  const graph = useRef(null);
  // Hide unreadable labels at low zoom without rerendering thousands of nodes
  // on every wheel or pinch event.
  useLayoutEffect(() => {
    const update = ({ transform: [, , zoom] }) => {
      const detail = zoom < 0.18 ? 'overview' : zoom < 0.5 ? 'compact' : 'full';
      if (graph.current && graph.current.dataset.detail !== detail) graph.current.dataset.detail = detail;
    };
    update(graphStore.getState());
    return graphStore.subscribe(update);
  }, [graphStore]);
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

  const { folderPositions, cardPositions, geometry } = useMemo(() => {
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
    return { folderPositions, cardPositions, geometry: { cards, frames, links, dotOffset: dotTrackHeight / 2 } };
  }, [positions, groups, folderByCard, links, customLayout]);

  useEffect(() => {
    if (!refit.current || waiting) return;
    const frame = requestAnimationFrame(() => {
      // defaultViewport only applies on mount. Keep the existing graph mounted
      // when switching layouts and restore the other camera explicitly.
      if (refit.current === 'restore' && viewport.defaultViewport) setViewport(viewport.defaultViewport);
      else fitView(GRAPH_FIT_OPTIONS);
      refit.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, setViewport, arrangement, waiting, viewport.defaultViewport]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(arrangement));
    } catch {
      // The current view retains the arrangement when storage is unavailable.
    }
  }, [arrangement, storageKey]);

  const highlight = useCallback((kind, id) => {
    setSelection(current => current?.kind === kind && current.id === id ? null : { kind, id });
  }, []);
  const clickNode = useCallback((_, node) => {
    if (node.type === 'relationship') highlight('card', node.id);
  }, [highlight]);
  const openNode = useCallback((_, node) => {
    if (node.type === 'relationship') onOpen(node.id);
  }, [onOpen]);
  const activeId = selection?.kind === 'card' && positions.has(selection.id) ? selection.id : null;
  const activeGroup = selection?.kind === 'folder' ? groups.find(group => group.id === selection.id) : null;
  const selectedMembers = useMemo(() => activeGroup ? new Set(activeGroup.cardIds) : null, [activeGroup]);
  const dimmed = activeId !== null || selectedMembers !== null;
  const folderNodes = useMemo(() => groups.map(group => ({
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
  })), [groups, folderPositions, folderTints, activeGroup, highlight]);
  const cardNodes = useMemo(() => nodes.filter(node => positions.has(node.id)).map(node => {
    const folder = folderByCard.get(node.id);
    const parentId = folder ? folderNodeId(folder.id) : null;
    const kind = node.archived && node.artifactPath ? 'archive' : node.kind;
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
      zIndex: 2,
      ariaRole: 'button',
      ariaLabel: `${labelByKind[kind] ?? 'Карточка'}: ${node.title}`,
      domAttributes: { 'aria-pressed': false, 'aria-keyshortcuts': 'Enter Space' },
      data: {
        kind,
        title: node.title,
        tint: canvasTint(node.color),
        size: Math.min(26, 14 + neighbors.get(node.id).size * 3),
        state: 'normal',
      },
    };
  }), [nodes, positions, folderByCard, cardPositions, neighbors]);
  const graphNodes = useMemo(() => [...folderNodes, ...cardNodes.map(node => {
    const active = node.id === activeId;
    const member = selectedMembers?.has(node.id);
    const adjacent = neighbors.get(activeId)?.has(node.id);
    if (!active && !member && !adjacent) return node;
    return {
      ...node,
      zIndex: active || member ? 4 : 3,
      domAttributes: { ...node.domAttributes, 'aria-pressed': active },
      data: { ...node.data, state: active ? 'active' : member ? 'member' : 'adjacent' },
    };
  })], [folderNodes, cardNodes, activeId, selectedMembers, neighbors]);

  useLayoutEffect(() => {
    const { nodes: previous, nodeLookup, setNodes } = graphStore.getState();
    setNodes(graphNodes.map((node, index) => {
      // The store adds measurements after mount. Preserve those references
      // for unchanged cards so a highlight only remeasures affected labels.
      const measured = previous[index];
      if (measured?.id === node.id && measured.data === node.data && measured.position === node.position) return measured;
      const current = nodeLookup.get(node.id);
      return current?.dragging && current.parentId === node.parentId
        ? { ...node, position: current.position, dragging: true }
        : node;
    }));
  }, [graphStore, graphNodes]);

  const clearSelection = useCallback(() => setSelection(null), []);
  const rememberPositions = useCallback(changes => {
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
  }, [graphStore, layoutMode]);

  function resetArrangement() {
    refit.current = 'fit';
    setArrangement(current => ({ ...current, [layoutMode]: {} }));
  }

  function toggleGrouping() {
    refit.current = 'restore';
    setSelection(null);
    setArrangement(current => ({ ...current, mode: current.mode === 'grouped' ? 'free' : 'grouped' }));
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

  // Don't fit to a partial index while a folder is opening.
  if (waiting) return <section ref={graph} className="relationship-graph" aria-label="Граф связей">
    <p className="relationship-graph-empty" role="status">Загружаем граф…</p>
  </section>;

  return (
    <section ref={graph} className="relationship-graph" data-dimmed={dimmed} aria-label="Граф связей" onKeyDownCapture={activate}>
      <ReactFlow id="relationship-flow" defaultNodes={graphNodes} nodeTypes={nodeTypes}
        {...viewport} fitView={!viewport.defaultViewport} fitViewOptions={GRAPH_FIT_OPTIONS}
        colorMode="dark" minZoom={0.05} maxZoom={2.25}
        nodesConnectable={false} elementsSelectable={false} edgesFocusable={false}
        nodeDragThreshold={3} nodeClickDistance={3} panOnDrag={panButtons} panOnScroll
        zoomOnPinch zoomActivationKeyCode={zoomKeys}
        connectOnClick={false} zoomOnDoubleClick={false} deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
        ariaLabelConfig={ariaLabels}
        onNodesChange={rememberPositions}
        onNodeClick={clickNode} onNodeDoubleClick={openNode}
        onPaneClick={clearSelection}>
        <GraphConnections geometry={geometry} activeId={activeId} members={selectedMembers} />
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
}, sameGraph);
