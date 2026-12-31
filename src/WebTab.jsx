import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Globe, RefreshCw, X } from 'lucide-react';
import { maxSiteAddressLength, siteAddress } from './web-links.js';
import './web-tab.css';

const host = window.orbiwiseWebTabs && window.chrome?.webview;
const overlays = 'dialog[open], [aria-modal="true"], .canvas-context-menu, .workspace-switcher-panel, .theme-choices, .workspace-drag-label:not([hidden])';

function command(id, action, options) {
  host.postMessage({ type: 'web-tab', id, action, ...options });
}

// The native site is a sibling of the workspace. Its coordinates use physical
// pixels, including the display scale and any zoom applied to the workspace.
function positionSite(element, id, url) {
  let previous;
  let frame;
  function sync() {
    frame = null;
    const bounds = element.getBoundingClientRect();
    const hidden = document.hidden || !bounds.width || !bounds.height || element.closest('[inert]')
      || document.querySelector(overlays) || document.fullscreenElement;
    if (hidden) {
      if (previous !== null) command(id, 'hide');
      previous = null;
      return;
    }

    const px = value => Math.round(value * window.devicePixelRatio);
    const exclude = [];
    for (const panel of document.querySelectorAll('.pinned-panel, .toast')) {
      const rect = panel.getBoundingClientRect();
      if (rect.left >= bounds.right || rect.right <= bounds.left || rect.top >= bounds.bottom || rect.bottom <= bounds.top) continue;
      exclude.push({ x: px(rect.left - bounds.left), y: px(rect.top - bounds.top), width: px(rect.width), height: px(rect.height) });
    }
    const box = { x: px(bounds.x), y: px(bounds.y), width: px(bounds.width), height: px(bounds.height), exclude };
    const key = JSON.stringify(box);
    if (previous !== key) command(id, 'show', { ...box, url: url.current });
    previous = key;
  }
  function schedule() {
    frame ??= requestAnimationFrame(sync);
  }
  const resize = new ResizeObserver(schedule);
  resize.observe(element);
  const mutations = new MutationObserver(schedule);
  mutations.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['open', 'hidden', 'inert', 'data-workspace-pane', 'style'] });
  window.addEventListener('resize', schedule);
  document.addEventListener('fullscreenchange', schedule);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    resize.disconnect();
    mutations.disconnect();
    window.removeEventListener('resize', schedule);
    document.removeEventListener('fullscreenchange', schedule);
    document.removeEventListener('visibilitychange', sync);
    cancelAnimationFrame(frame);
    if (previous) command(id, 'hide');
  };
}

export default function WebTab({ tab: { id, url }, visible, focused, onFocus, onOpen, onChange }) {
  const address = useRef(null);
  const viewport = useRef(null);
  const currentUrl = useRef(url);
  const [draft, setDraft] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [state, setState] = useState({});
  const [visited, setVisited] = useState(visible);
  const [revision, setRevision] = useState(0);
  const active = Boolean(visible && url);
  useLayoutEffect(() => {
    currentUrl.current = url;
    setDraft(null);
    setInvalid(false);
  }, [url]);

  const receive = useEffectEvent(({ data }) => {
    if (data?.type !== 'web-tab' || data.id !== id) return;
    if (data.event === 'state') {
      setState(data);
      if (siteAddress(data.url)) onChange({ url: data.url, title: data.title });
    } else if (visible && data.event === 'focus') {
      setDraft(null);
      setInvalid(false);
      onFocus();
    } else if (visible && data.event === 'open' && siteAddress(data.url)) {
      onOpen(data.url);
    } else if (visible && data.event === 'shortcut') {
      document.dispatchEvent(new KeyboardEvent('keydown', {
        code: data.code, ctrlKey: true, shiftKey: data.shiftKey, bubbles: true, cancelable: true,
      }));
    }
  });
  useLayoutEffect(() => {
    if (!host) return;
    function listener(event) { receive(event); }
    host.addEventListener('message', listener);
    return () => {
      host.removeEventListener('message', listener);
      command(id, 'close');
    };
  }, [id]);
  useLayoutEffect(() => {
    if (host && active) return positionSite(viewport.current, id, currentUrl);
    if (!host && active) setVisited(true);
  }, [active, id]);

  function selectAddress() {
    address.current.focus();
    address.current.select();
  }
  useEffect(() => {
    if (!focused) return;
    if (!url) selectAddress();
    function shortcut(event) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.code !== 'KeyL'
        || event.defaultPrevented || document.querySelector(overlays)) return;
      event.preventDefault();
      selectAddress();
    }
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, [focused, url]);

  function reload() {
    if (host) command(id, state.loading ? 'stop' : 'reload');
    else setRevision(value => value + 1);
  }
  function submit(event) {
    event.preventDefault();
    const next = siteAddress(draft ?? url);
    if (!next) {
      setInvalid(true);
      return selectAddress();
    }
    setDraft(null);
    setInvalid(false);
    address.current.blur();
    if (host && url) command(id, 'navigate', { url: next });
    if (!host && next === url) reload();
    if (url !== next) onChange({ url: next });
  }

  return (
    <div className="web-tab">
      <form className="web-tab-bar" onSubmit={submit}>
        {host && <>
          <button type="button" className="workspace-action" aria-label="Назад" title="Назад"
            disabled={!state.canGoBack} onClick={() => command(id, 'back')}><ArrowLeft size={16} /></button>
          <button type="button" className="workspace-action" aria-label="Вперёд" title="Вперёд"
            disabled={!state.canGoForward} onClick={() => command(id, 'forward')}><ArrowRight size={16} /></button>
        </>}
        <button type="button" className="workspace-action" disabled={!url} onClick={reload}
          aria-label={state.loading ? 'Остановить загрузку' : 'Обновить страницу'}
          title={state.loading ? 'Остановить загрузку' : 'Обновить страницу'}>
          {state.loading ? <X size={16} /> : <RefreshCw size={15} />}
        </button>
        <div className="web-tab-address" data-invalid={invalid}>
          <Globe size={15} aria-hidden="true" />
          <input ref={address} value={draft ?? url} placeholder="Адрес сайта" aria-label="Адрес сайта" aria-invalid={invalid}
            autoComplete="off" spellCheck={false} inputMode="url" maxLength={maxSiteAddressLength} dir="ltr"
            onFocus={event => event.target.select()} onChange={event => { setDraft(event.target.value); setInvalid(false); }}
            onKeyDown={event => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
              setInvalid(false);
              event.target.blur();
            }} />
          <button type="submit" className="workspace-action" aria-label="Перейти" title="Перейти">
            <ArrowRight size={16} />
          </button>
        </div>
        {url && <a className="workspace-action" href={url} target="_blank" rel="noopener noreferrer"
          title="Открыть во внешнем браузере" aria-label="Открыть во внешнем браузере"><ArrowUpRight size={18} /></a>}
      </form>
      {invalid && <div role="alert" className="web-tab-hint">Укажи адрес сайта без логина и пароля, например https://example.com.</div>}
      <div className="web-tab-content" ref={viewport}>
        {!url ? <div className="web-tab-empty">
          <Globe size={38} strokeWidth={1.4} aria-hidden="true" />
          <h2>Открыть сайт</h2>
          <p>Вставь ссылку в адресную строку и нажми Enter.</p>
        </div> : host ? state.error && <div className="web-tab-empty" role="alert">
          <p>{state.error}</p>
          <button type="button" className="button outline" onClick={reload}>Повторить</button>
        </div> : (visible || visited) && <iframe key={revision + url} title="Сайт" src="/site-frame.html" referrerPolicy="no-referrer"
          sandbox="allow-forms allow-scripts" onLoad={event => event.currentTarget.contentWindow.postMessage(url, '*')} />}
      </div>
      {url && !host && <div className="web-tab-hint">
        Если сайт запрещает встраивание, <a href={url} rel="noopener noreferrer" target="_blank">открой его в браузере</a>.
      </div>}
    </div>
  );
}
