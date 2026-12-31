import { siteAddress } from './web-links.js';

export const CANVAS_TAB_ID = 'canvas';
const historyLimit = 20;
const webTabId = /^web-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u;

function siteInfo(id, value) {
  if (!webTabId.test(id)) return null;
  if (value?.url === '') return { url: '', title: 'Новая вкладка' };
  const url = siteAddress(value?.url);
  if (!url) return null;
  const title = typeof value.title === 'string' && value.title.trim().slice(0, 180);
  return { url, title: title || new URL(url).host };
}

export const initialWorkspace = {
  focusedPane: 'left',
  panes: [{ id: 'left', tabs: [CANVAS_TAB_ID], activeId: CANVAS_TAB_ID }],
  ratio: 50,
  pinned: [],
  closed: [],
};

export function restoreWorkspace(saved, validIds) {
  const stored = Array.isArray(saved?.panes) ? saved.panes : [];
  const seen = new Set();
  const sites = {};
  function available(id) {
    if (typeof id !== 'string' || !id || seen.has(id)) return false;
    if (webTabId.test(id)) {
      const site = siteInfo(id, saved?.sites?.[id]);
      if (!site) return false;
      sites[id] = site;
    } else if (validIds && id !== CANVAS_TAB_ID && !validIds.has(id)) return false;
    seen.add(id);
    return true;
  }
  const panes = [];
  for (const id of ['left', 'right']) {
    const pane = stored.find(item => item?.id === id);
    if (!Array.isArray(pane?.tabs)) continue;
    const tabs = pane.tabs.filter(available);
    // Keep an intentionally empty split, but discard a pane whose files disappeared.
    if (!tabs.length && pane.tabs.length) continue;
    panes.push({ id, tabs, activeId: tabs.includes(pane.activeId) ? pane.activeId : tabs[0] ?? null });
  }
  if (!panes.length) panes.push({ id: 'left', tabs: [], activeId: null });
  if (!seen.has(CANVAS_TAB_ID)) {
    panes[0].tabs.unshift(CANVAS_TAB_ID);
    panes[0].activeId ??= CANVAS_TAB_ID;
    seen.add(CANVAS_TAB_ID);
  }
  if (panes.length === 1) panes[0].id = 'left';

  const pinned = Array.isArray(saved?.pinned)
    ? [...new Set(saved.pinned)].filter(id => id !== CANVAS_TAB_ID && seen.has(id))
    : [];
  const closed = [];
  if (Array.isArray(saved?.closed)) {
    for (const entry of saved.closed.slice(-historyLimit).reverse()) {
      if (!entry || !available(entry.tabId)) continue;
      closed.unshift({
        tabId: entry.tabId,
        paneId: entry.paneId === 'right' ? 'right' : 'left',
        index: Number.isInteger(entry.index) ? entry.index : 0,
        emptyPane: ['left', 'right'].includes(entry.emptyPane) ? entry.emptyPane : null,
      });
    }
  }
  return {
    focusedPane: panes.some(pane => pane.id === saved?.focusedPane) ? saved.focusedPane : 'left',
    panes, pinned, closed,
    ...(Object.keys(sites).length && { sites }),
    ratio: Number.isFinite(saved?.ratio) && saved.ratio >= 0 && saved.ratio <= 100 ? saved.ratio : 50,
  };
}

function withoutTab(pane, tabId) {
  const index = pane.tabs.indexOf(tabId);
  if (index < 0) return pane;
  const tabs = pane.tabs.filter(id => id !== tabId);
  const activeId = pane.activeId === tabId ? tabs[Math.min(index, tabs.length - 1)] ?? null : pane.activeId;
  return { ...pane, tabs, activeId };
}

function activate(workspace, pane, tabId) {
  if (pane.activeId === tabId && workspace.focusedPane === pane.id) return workspace;
  return {
    ...workspace,
    focusedPane: pane.id,
    panes: workspace.panes.map(item => item === pane ? { ...item, activeId: tabId } : item),
  };
}

function placeTab(workspace, target, tabId, index) {
  // The drop slot refers to the strip before removing the dragged tab.
  const previous = target.tabs.indexOf(tabId);
  let slot = Number.isInteger(index) ? Math.max(0, Math.min(index, target.tabs.length)) : target.tabs.length;
  if (previous >= 0 && previous < slot) slot--;
  if (previous === slot) return activate(workspace, target, tabId);
  const panes = workspace.panes.map(pane => {
    const remaining = withoutTab(pane, tabId);
    if (pane !== target) return remaining;
    const tabs = remaining.tabs.slice();
    tabs.splice(slot, 0, tabId);
    return { ...pane, tabs, activeId: tabId };
  });
  const closed = (workspace.closed ?? []).filter(entry => entry.tabId !== tabId);
  return { ...workspace, panes, focusedPane: target.id, closed };
}

export function openForkBeside(workspace, sourceId, forkId) {
  if (!forkId || forkId === sourceId || forkId === CANVAS_TAB_ID || sourceId === CANVAS_TAB_ID) return workspace;
  const source = workspace.panes.find(pane => pane.tabs.includes(sourceId));
  // The source may have been closed while Codex was creating the new thread.
  if (!source) return updateWorkspace(workspace, { type: 'open', tabId: forkId });

  const current = activate(workspace, source, sourceId);
  const other = current.panes.find(pane => pane.id !== source.id);
  if (other) return placeTab(current, other, forkId);

  const right = { id: 'right', tabs: [], activeId: null };
  return placeTab({ ...current, panes: [...current.panes, right] }, right, forkId);
}

export function updateWorkspace(workspace, { type, tabId, sourceId, paneId, index, value, saved, validIds }) {
  const { panes, focusedPane, pinned = [], closed = [] } = workspace;
  const source = panes.find(pane => pane.tabs.includes(tabId));
  const target = panes.find(pane => pane.id === paneId);
  const focused = panes.find(pane => pane.id === focusedPane) ?? panes[0];

  switch (type) {
    case 'open-site': {
      const site = siteInfo(tabId, value);
      if (!site || source) return workspace;
      const next = updateWorkspace(workspace, { type: 'open', tabId, paneId });
      return { ...next, sites: { ...workspace.sites, [tabId]: site } };
    }
    case 'update-site': {
      const current = workspace.sites?.[tabId];
      if (!source || !current) return workspace;
      const site = siteInfo(tabId, value);
      if (!site || (current.url === site.url && current.title === site.title)) return workspace;
      return { ...workspace, sites: { ...workspace.sites, [tabId]: site } };
    }
    case 'restore':
      return restoreWorkspace(saved === undefined ? workspace : saved, validIds);
    case 'ratio':
      return Number.isFinite(value) ? { ...workspace, ratio: Math.max(0, Math.min(value, 100)) } : workspace;
    case 'focus':
      return target && focusedPane !== target.id ? { ...workspace, focusedPane: target.id } : workspace;
    case 'select':
      return source && (!target || source === target) ? activate(workspace, source, tabId) : workspace;
    case 'pin':
      if (!source || tabId === CANVAS_TAB_ID) return workspace;
      return { ...workspace, pinned: pinned.includes(tabId) ? pinned.filter(id => id !== tabId) : [...pinned, tabId] };
    case 'fork':
      return openForkBeside(workspace, sourceId, tabId);
    case 'open': {
      if (!tabId) return workspace;
      if (source && (!target || target === source)) return activate(workspace, source, tabId);
      const destination = focused.activeId === CANVAS_TAB_ID
        ? panes.find(pane => pane !== focused) ?? focused
        : focused;
      return placeTab(workspace, target ?? destination, tabId);
    }
    case 'close': {
      if (!source || tabId === CANVAS_TAB_ID || pinned.includes(tabId)) return workspace;
      const remaining = withoutTab(source, tabId);
      const next = panes.map(pane => pane === source ? remaining : pane);
      const emptyPane = remaining.tabs.every(id => id === CANVAS_TAB_ID)
        ? next.find(pane => !pane.tabs.length)?.id ?? null
        : null;
      const entry = { tabId, paneId: source.id, index: source.tabs.indexOf(tabId), emptyPane };
      const history = [...closed, entry].slice(-historyLimit);
      // Discard the URL as soon as the last reference in recent closures expires.
      if (closed.length >= historyLimit && workspace.sites?.[closed[0].tabId]) {
        const sites = { ...workspace.sites };
        delete sites[closed[0].tabId];
        workspace = { ...workspace, sites };
        if (!Object.keys(sites).length) delete workspace.sites;
      }
      if (emptyPane) {
        const other = next.find(pane => pane.id !== emptyPane);
        return { ...workspace, closed: history, focusedPane: 'left', panes: [{ ...other, id: 'left' }] };
      }
      return { ...workspace, closed: history, panes: next };
    }
    case 'reopen': {
      const entry = closed.at(-1);
      if (!entry) return workspace;
      const next = entry.emptyPane && panes.length === 1
        ? ['left', 'right'].map(id => id === entry.emptyPane ? { id, tabs: [], activeId: null } : { ...panes[0], id })
        : panes;
      const destination = next.find(pane => pane.id === entry.paneId) ?? focused;
      return placeTab({ ...workspace, panes: next }, destination, entry.tabId, entry.index);
    }
    case 'split': {
      if (panes.length > 1) return workspace;
      const [left] = panes;
      const splitId = source ? tabId : left.activeId !== CANVAS_TAB_ID ? left.activeId
        : left.tabs.findLast(id => id !== CANVAS_TAB_ID) ?? null;
      const remaining = splitId ? withoutTab(left, splitId) : left;
      const leftPane = remaining.tabs.includes(CANVAS_TAB_ID) ? { ...remaining, activeId: CANVAS_TAB_ID } : remaining;
      return {
        ...workspace,
        focusedPane: splitId ? 'right' : 'left',
        panes: [leftPane, { id: 'right', tabs: splitId ? [splitId] : [], activeId: splitId }],
      };
    }
    case 'move':
      return source && target ? placeTab(workspace, target, tabId, index) : workspace;
    case 'merge': {
      if (panes.length < 2) return workspace;
      const tabs = [CANVAS_TAB_ID, ...panes.flatMap(pane => pane.tabs).filter(id => id !== CANVAS_TAB_ID)];
      return { ...workspace, focusedPane: 'left', panes: [{ id: 'left', tabs, activeId: focused.activeId ?? CANVAS_TAB_ID }] };
    }
    default:
      return workspace;
  }
}
