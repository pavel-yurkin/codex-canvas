import { useEffect, useLayoutEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { appearanceKey, readAppearance, saveAppearance, themes } from './appearance.js';
import cat from './cat.svg';
import './theme-switcher.css';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export function useAppearance() {
  const [settings, setSettings] = useState(readAppearance);
  const [reduced, setReduced] = useState(reducedMotion.matches);
  const { theme, paused } = settings;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.dataset.motion = paused || reduced ? 'paused' : 'running';
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--panel').trim();
  }, [theme, paused, reduced]);

  useEffect(() => {
    const sync = event => {
      if (!event.key || event.key === appearanceKey) setSettings(readAppearance());
    };
    const motionChanged = event => setReduced(event.matches);
    window.addEventListener('storage', sync);
    reducedMotion.addEventListener('change', motionChanged);
    return () => {
      window.removeEventListener('storage', sync);
      reducedMotion.removeEventListener('change', motionChanged);
    };
  }, []);

  function update(patch) {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveAppearance(next);
  }
  return { theme, paused, reduced, update };
}

// The swatches share the silhouettes and palette of each canvas.
function Swatch({ id }) {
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
      {id === 'aurora' && <>
        <circle cx="8" cy="8" r="1" fill="#eaffff" /><circle cx="24" cy="6" r=".8" fill="#c1cdff" />
        <path fill="#373e9f" d="M0 22 8 14 15 21 24 13 32 22V32H0Z" />
        <path fill="#101747" d="M0 25 7 21 11 23 18 17 25 24 32 19V32H0Z" />
      </>}
      {id === 'synth' && <>
        <circle cx="16" cy="16" r="11" fill="url(#synth-sunset)" />
        <defs>
          <linearGradient id="synth-sunset" x2="0" y2="1">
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
  const hint = reduced ? 'Анимация отключена в настройках системы'
    : paused ? 'Включить анимацию тем' : 'Приостановить анимацию тем';
  const MotionIcon = paused || reduced ? Play : Pause;

  function navigate(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = themes.indexOf(theme);
    const next = {
      ArrowLeft: (index + themes.length - 1) % themes.length,
      ArrowRight: (index + 1) % themes.length,
      Home: 0,
      End: themes.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.currentTarget.children[next].focus({ preventScroll: true });
    update({ theme: themes[next] });
  }

  return (
    <div className="theme-switcher">
      <div role="radiogroup" aria-label="Тема оформления" className="theme-choices" onKeyDown={navigate}>
        {themes.map(item => (
          <button type="button" className="theme-choice" key={item.id} role="radio" aria-label={item.name}
            aria-checked={item === theme} tabIndex={item === theme ? 0 : -1}
            title={item.name + (item.animated ? ' · С анимацией' : '')} onClick={() => update({ theme: item })}>
            <Swatch id={item.id} />
            <span>{item.name}</span>
          </button>
        ))}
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
