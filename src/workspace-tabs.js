export const CANVAS_TAB_ID = 'canvas';

export const initialWorkspace = {
  focusedPane: 'left',
  panes: [{ id: 'left', tabs: [CANVAS_TAB_ID], activeId: CANVAS_TAB_ID }],
};

function withoutTab(pane, tabId) {
  const index = pane.tabs.indexOf(tabId);
  const tabs = pane.tabs.filter(id => id !== tabId);
  const activeId = pane.activeId === tabId ? tabs[Math.min(index, tabs.length - 1)] ?? null : pane.activeId;
  return { ...pane, tabs, activeId };
}

function activate(workspace, pane, tabId) {
  if (pane.activeId === tabId && workspace.focusedPane === pane.id) return workspace;
  return {
    focusedPane: pane.id,
    panes: workspace.panes.map(item => item === pane ? { ...item, activeId: tabId } : item),
  };
}

export function updateWorkspace(workspace, { type, tabId, paneId }) {
  const { panes, focusedPane } = workspace;
  const source = panes.find(pane => pane.tabs.includes(tabId));
  const target = panes.find(pane => pane.id === paneId);
  const focused = panes.find(pane => pane.id === focusedPane) ?? panes[0];

  switch (type) {
    case 'focus':
      return target && focusedPane !== target.id ? { ...workspace, focusedPane: target.id } : workspace;
    case 'select':
      return source && (!target || source === target) ? activate(workspace, source, tabId) : workspace;
    case 'open': {
      if (source) return activate(workspace, source, tabId);
      const destination = focused.activeId === CANVAS_TAB_ID
        ? panes.find(pane => pane !== focused) ?? focused
        : focused;
      return {
        focusedPane: destination.id,
        panes: panes.map(pane => pane === destination ? { ...pane, tabs: [...pane.tabs, tabId], activeId: tabId } : pane),
      };
    }
    case 'close':
      if (!source || tabId === CANVAS_TAB_ID) return workspace;
      return { ...workspace, panes: panes.map(pane => pane === source ? withoutTab(pane, tabId) : pane) };
    case 'split': {
      if (panes.length > 1) return workspace;
      const [left] = panes;
      const splitId = source ? tabId : left.activeId !== CANVAS_TAB_ID ? left.activeId
        : left.tabs.findLast(id => id !== CANVAS_TAB_ID) ?? null;
      const remaining = splitId ? withoutTab(left, splitId) : left;
      const leftPane = remaining.tabs.includes(CANVAS_TAB_ID) ? { ...remaining, activeId: CANVAS_TAB_ID } : remaining;
      return {
        focusedPane: splitId ? 'right' : 'left',
        panes: [leftPane, { id: 'right', tabs: splitId ? [splitId] : [], activeId: splitId }],
      };
    }
    case 'move':
      if (!source || !target || source === target) return workspace;
      return {
        focusedPane: target.id,
        panes: panes.map(pane => {
          if (pane === source) return withoutTab(pane, tabId);
          if (pane === target) return { ...pane, tabs: [...pane.tabs, tabId], activeId: tabId };
          return pane;
        }),
      };
    case 'merge': {
      if (panes.length < 2) return workspace;
      const tabs = [CANVAS_TAB_ID, ...panes.flatMap(pane => pane.tabs).filter(id => id !== CANVAS_TAB_ID)];
      return { focusedPane: 'left', panes: [{ id: 'left', tabs, activeId: focused.activeId ?? CANVAS_TAB_ID }] };
    }
    default:
      return workspace;
  }
}
