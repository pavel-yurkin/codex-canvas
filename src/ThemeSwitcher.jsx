import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Pause, Play } from 'lucide-react';
import { appearanceKey, readAppearance, saveAppearance, themes } from './appearance.js';
import cat from './cat.svg';
import './theme-switcher.css';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export function useAppearance(workspaceId) {
  const [settings, setSettings] = useState(() => readAppearance(workspaceId));
  const [reduced, setReduced] = useState(reducedMotion.matches);
  const { theme, paused } = settings;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.dataset.motion = paused || reduced ? 'paused' : 'running';
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--panel').trim();
  }, [theme, paused, reduced]);

  useEffect(() => {
    const key = appearanceKey(workspaceId);
    const sync = event => {
      if (event.key === key || event.key === null) setSettings(readAppearance(workspaceId));
    };
    const motionChanged = event => setReduced(event.matches);
    window.addEventListener('storage', sync);
    reducedMotion.addEventListener('change', motionChanged);
    return () => {
      window.removeEventListener('storage', sync);
      reducedMotion.removeEventListener('change', motionChanged);
    };
  }, [workspaceId]);

  function update(patch) {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveAppearance(next, workspaceId);
  }
  return { theme, paused, reduced, update };
}

// The swatches share the silhouettes and palette of each canvas.
function Swatch({ id }) {
  const sunset = useId();
  if (id === 'cat') return <img src={cat} alt="" draggable="false" className="theme-swatch swatch-cat" width="23" height="23" />;
  return (
    <svg viewBox="0 0 32 32" width="23" height="23" className={'theme-swatch swatch-' + id} aria-hidden="true">
      {id === 'taiga' && <>
        <circle cx="20" cy="10" r="5" fill="#dbffbe" />
        <path fill="#298463" d="M0 9 10 16 15 13 24 18 32 11V32H0Z" />
        <path fill="#0b4438" d="m0 22 17-3 15-3v16H0Z" />
        <path fill="#03281e" d="M0 27h3l5-12H6l5-10 5 10h-2l5 11 5-15 7 15h1v6H0Z" />
      </>}
      {id === 'black' && <>
        <circle cx="16" cy="16" r="11.5" fill="#f3f5ff" />
        <circle cx="14.6" cy="17.4" r="11.7" fill="#030305" />
        <path fill="#fff" d="M24 2Q24.3 8 30 8.5Q24.4 9 24 15Q23.5 9 18 8.5Q23.5 8 24 2Z" />
      </>}
      {id === 'sapphire' && <>
        <path fill="#509cff" d="M3 13 9 6H23L29 13 16 28Z" />
        <path fill="#b9eaff" d="M3 13 9 6H23L20 13 16 6 11 13Z" />
        <path fill="#1953c1" d="M9 6 11 13 16 6ZM3 13H11L16 28ZM20 13H29L16 28Z" />
        <path fill="#78d8ff" d="M11 13H20L16 28Z" />
      </>}
      {id === 'amethyst' && <>
        <path fill="#9451eb" d="M2 14 8 11 16 23 23 11 30 12 23 28H9Z" />
        <path fill="#d9b8ff" d="M2 14 8 11 7 17ZM23 11 30 12 23 18Z" />
        <path fill="#c392ff" d="M10 10 17 2 22 10 20 29 12 29Z" />
        <path fill="#f3e5ff" d="M10 10 17 2 16 14Z" />
        <path fill="#7338cb" d="M16 14 22 10 20 29H16Z" />
      </>}
      {id === 'amber' && <>
        <path fill="#ff812d" d="M17 3Q19 7 25 14C36 30 7 36 6 21Q5 16 17 3Z" />
        <path fill="#ffcc72" d="M17 3Q14 15 21 18 26 21 21 27Q10 32 6 22 4 17 17 3Z" />
        <path fill="#fff1bc" d="M12 14Q6 21 12 24Q10 18 12 14Z" />
      </>}
      {id === 'titans' && <>
        <path fill="#131225" d="M2 32 6 23 4 16 11 8 21 8 28 16 26 23 30 32Z" />
        <path fill="#35295a" d="M0 5 13 13 16 5 19 13 32 5 24 17 20 24 16 28 12 24 8 17Z" />
        <path fill="#d879ff" d="M0 5 13 13 15 17 7 12ZM16 5 16 13 13 13Z" />
        <path fill="#82faff" d="M32 5 19 13 17 17 25 12Z" />
        <path fill="#080d1a" d="M6 14 16 18 26 14 23 23 16 29 9 23Z" />
        <path fill="#67ffff" d="M8 16 15 19 13 21 10 20ZM24 16 17 19 19 21 22 20Z" />
        <path fill="#998ce5" d="M16 20 19 25 16 28 13 25Z" />
      </>}
      {id === 'oni' && <>
        <path fill="#fadbcc" d="M5 10H26L24 22 15 29 8 23Z" />
        <path fill="#eee8ff" d="M3 32C0 20 1 4 15 4Q32 3 30 30L23 24 22 12 13 19 15 13 8 16 7 28Z" />
        <path fill="#8f1332" d="M10 13Q3 11 4 2L13 10ZM20 10L28 1Q27 11 23 13Z" />
        <path fill="#201022" d="M7 17L14 19 10 21ZM16 19L24 16 21 21Z" />
        <path fill="#e62038" d="M18 22L23 20 20 24Z" />
      </>}
      {id === 'club' && <>
        <path fill="#ffe1df" d="M7 8H26L22 23 14 29 6 22Z" />
        <path fill="#ff4089" d="M1 30Q-3 1 14 2Q25 2 24 11L17 7 11 16 12 10 5 17 7 26Z" />
        <path fill="#b08bff" d="M14 2Q32-1 32 18V32L19 31 24 21 21 13 15 16 19 10Z"/>
        <path fill="#1b0a30" d="M5 16L13 18 10 20ZM15 18L23 15 19 20Z" />
        <path fill="#cb0244" d="M11 23L17 22 14 25Z" />
        <path fill="#abffff" d="M25 14L26 20 31 21 26 22 25 28 24 22 19 21 24 20Z" />
      </>}
      {id === 'phantom' && <>
        <path fill="#9363ff" d="M16 31Q0 24 2 9L8 13 7 3 13 8 18 0 23 10 28 5 27 16 32 12Q30 25 16 31Z" />
        <path fill="#56faff" d="M16 30Q4 24 4 15L10 19 14 7 20 13 25 10 24 20 29 16Q27 26 16 30Z" />
        <path fill="#d0edff" stroke="#1b2159" d="M7 16Q7 7 16 7T25 16L24 22 21 23 20 27 12 27 11 23 8 22Z" />
        <path fill="#111340" d="M9 15L15 18Q10 22 9 15M23 15L17 18Q22 22 23 15M16 19L18 23H14Z" />
      </>}
      {id === 'allin' && <>
        <rect x="5" y="6" width="14" height="20" rx="2" fill="#fff1d2" transform="rotate(-23 12 16)" />
        <g transform="rotate(18 19 16)">
          <rect x="12" y="5" width="14" height="21" rx="2" fill="#7d0826" stroke="#ffce75" />
          <path fill="#ffce75" d="M19 13C15 9 10 14 19 21C28 14 23 9 19 13Z" />
        </g>
      </>}
      {id === 'venom' && <>
        <path fill="#171c0a" d="M1 3 16 9 31 3 27 19 16 25 5 19Z" />
        <path fill="#c0ff32" d="m6 10 8 4-5 1zm20 0-8 4 5 1z" />
        <path fill="#fffde1" d="M7 17l5 2-1 7zm18 0-5 2 1 7z" />
        <path fill="#a568ff" d="M14 20h4v6l4 4-6-2-6 2 4-4z" />
      </>}
      {id === 'bite' && <>
        <path fill="#ff387c" d="M1 14 10 8Q13 6 16 9Q19 6 22 8L31 14Q16 37 1 14" />
        <path fill="#330520" d="M4 14Q16 12 28 14Q16 26 4 14" />
        <path fill="#fff4e9" d="M8 14h5l-1 7zm16 0h-5l1 7z" />
        <path stroke="#ffb5d1" strokeWidth="1.5" d="m9 10 4-1m1 14h5" />
      </>}
      {id === 'censor' && <>
        <path fill="#fff3d3" d="M1 16Q16 0 31 16Q16 32 1 16" />
        <circle cx="16" cy="16" r="7" fill="#171412" />
        <circle cx="18" cy="14" r="2" fill="#fff3d3" />
        <path stroke="#ff3d1b" strokeWidth="4" d="M2 25 30 7" />
      </>}
      {id === 'aurora' && <>
        <circle cx="8" cy="8" r="1" fill="#eaffff" /><circle cx="24" cy="6" r=".8" fill="#c1cdff" />
        <path fill="#373e9f" d="M0 22 8 14 15 21 24 13 32 22V32H0Z" />
        <path fill="#101747" d="M0 25 7 21 11 23 18 17 25 24 32 19V32H0Z" />
      </>}
      {id === 'synth' && <>
        <circle cx="16" cy="16" r="11" fill={`url(#${sunset})`} />
        <defs>
          <linearGradient id={sunset} x2="0" y2="1">
            <stop stopColor="#ffdc68" /><stop offset="1" stopColor="#fb167a" />
          </linearGradient>
        </defs>
        <path stroke="#690674" strokeWidth="1.3" d="M4 13H28M4 16.5H28M4 20H28M4 23.5H28" />
        <path fill="#1d093d" d="M0 15 12 23 19 21 22 22 32 16V32H0Z" />
      </>}
      {id === 'matrix' && <>
        <path stroke="#42ff5b" strokeWidth="2.8" strokeDasharray="3 1.5" d="M6 4v14m5-18v27m5-16v22m5-32v12m5-7v20" />
        <path stroke="#dcffc7" strokeWidth="3" d="M6 18v3m5 5v3m5-18v3m5-1v3m5 5v3" />
      </>}
      {id === 'anime' && <>
        <path fill="#ffe4d8" d="M4 13Q16 2 28 13V22C28 33 4 33 4 22Z" />
        <path fill="#ff68ac" d="M0 0H32V30L27 25L24 13L25 16Q20 14 18 9L17 16L13 12Q11 15 7 16L8 13L5 27L0 30Z" />
        <path fill="#ffabd4" d="M4 11Q10 1 18 4L14 8L12 6L10 10Z" />
        <path fill="#67fff2" d="M24 2L25.7 7L31 8L26 10L25 15L23 10L18 9L22 7Z" />
        <ellipse cx="11" cy="20" rx="3.1" ry="4.3" fill="#341439" />
        <path fill="#48ddd8" d="M9 21Q11 22 13 21Q11 26 9 21Z" />
        <circle cx="12" cy="18.5" r="1.25" fill="#fff" />
        <path stroke="#341439" strokeWidth="2" strokeLinecap="round" fill="none" d="M19 21Q21 17 24 20" />
        <path stroke="#ff8f99" strokeWidth="2" strokeLinecap="round" d="M6 23H8M22 23H25" />
        <path fill="#d3366f" d="M14 24H19Q17 30 14 24Z" />
      </>}
    </svg>
  );
}

export default function ThemeSwitcher({ theme, paused, reduced, update }) {
  const [open, setOpen] = useState(false);
  const picker = useRef(null);
  const trigger = useRef(null);
  const list = useRef(null);
  const listId = useId();
  const hint = reduced ? 'Анимация отключена в настройках системы'
    : paused ? 'Включить анимацию тем' : 'Приостановить анимацию тем';
  const MotionIcon = paused || reduced ? Play : Pause;

  useLayoutEffect(() => {
    if (!open) return;
    list.current.querySelector('[aria-selected="true"]').focus();
    function outside(event) {
      if (!picker.current.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current.focus({ preventScroll: true });
  }

  function navigate(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close();
      return;
    }
    const options = list.current.children;
    const index = [...options].indexOf(event.target);
    const next = {
      ArrowUp: (index + options.length - 1) % options.length,
      ArrowDown: (index + 1) % options.length,
      Home: 0,
      End: options.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    options[next].focus();
  }

  return (
    <div className="theme-switcher">
      <div className="theme-picker" ref={picker} onKeyDown={navigate}
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
        <button type="button" ref={trigger} className="theme-trigger" aria-haspopup="listbox"
          aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-label={`Тема оформления «${theme.name}»`} title="Сменить тему оформления"
          onClick={() => setOpen(!open)}>
          <Swatch id={theme.id} />
          <span>{theme.name}</span>
          <ChevronDown className="theme-chevron" size={15} aria-hidden="true" />
        </button>
        {open && (
          <div className="theme-choices" ref={list} id={listId} role="listbox" aria-label="Тема оформления">
            {themes.map(item => (
              <button type="button" className="theme-choice" key={item.id} role="option" aria-label={item.name}
                aria-selected={item === theme} tabIndex={-1}
                title={item.name + (item.animated ? ' · С анимацией' : '')}
                onClick={() => { update({ theme: item }); close(); }}>
                <Swatch id={item.id} />
                <span>{item.name}</span>
                {item.animated && <Play size={11} className="theme-animated" aria-hidden="true" />}
                {item === theme && <Check className="theme-check" size={16} strokeWidth={2.5} aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}
      </div>
      {theme.animated && (
        <button type="button" className="theme-motion" disabled={reduced} title={hint} aria-label={hint}
          onClick={() => update({ paused: !paused })}>
          <MotionIcon size={14} fill="currentColor" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
