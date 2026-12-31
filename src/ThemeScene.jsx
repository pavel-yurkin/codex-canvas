import { lazy, memo, Suspense, useEffect } from 'react';
import CatScene from './CatScene.jsx';
import './theme-scene.css';

// A fixed sequence keeps the artwork in place when the board renders or the
// user switches tabs.
function sequence(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function Stars() {
  const rand = sequence(431);
  return (
    <svg className="theme-stars" width="100%" height="100%">
      {Array.from({ length: 175 }, (_, i) => (
        <circle key={i} cx={rand() * 100 + '%'} cy={rand() * 80 + '%'} r={rand() * 1.15 + .35} opacity={rand() * .75 + .2} />
      ))}
      <defs><path id="glint" d="M0-6Q.6-.6 5 0 .6.6 0 6-.6.6-5 0-.6-.6 0-6" /></defs>
      {Array.from({ length: 8 }, (_, i) => <use key={i} href="#glint" x={rand() * 99 + '%'} y={rand() * 47 + '%'} />)}
    </svg>
  );
}

function Aurora() {
  return <>
    <svg className="aurora-sky" viewBox="0 0 1200 560" preserveAspectRatio="none">
      <defs>
        <linearGradient id="veil" x2="0" y2="1">
          <stop stopColor="#0dcff5" stopOpacity="0" />
          <stop offset=".58" stopColor="#0dcff5" stopOpacity=".09" />
          <stop offset=".92" stopColor="#36ffc7" stopOpacity=".52" />
          <stop offset="1" stopColor="#98ffe2" stopOpacity=".84" />
        </linearGradient>
        <linearGradient id="iris" x2="0" y2="1">
          <stop stopColor="#382cab" stopOpacity="0" />
          <stop offset=".72" stopColor="#5a5bf4" stopOpacity=".2" />
          <stop offset=".96" stopColor="#ca84ff" stopOpacity=".73" />
          <stop offset="1" stopColor="#ffa8ff" stopOpacity=".89" />
        </linearGradient>
      </defs>
      <path fill="url(#iris)" d="M0 400Q155 233 484 313C850 410 749 136 1200 170V-80H0Z" />
      <path fill="url(#veil)" d="M0 158C371 116 509 537 859 348Q994 256 1200 280V-60H0Z" />
      <path fill="url(#veil)" opacity=".64" d="M0 101C340 148 448 454 724 368S982 137 1200 153V-80H0Z" />
    </svg>
    <Stars />
    <svg className="aurora-ridge" viewBox="0 0 1200 300" preserveAspectRatio="none">
      <path fill="#283269" d="M0 9 141 88 182 74 217 93 258 72 385 131 491 160 604 134 667 152 744 109 828 132 951 71 1016 99 1082 65 1200 97V300H0Z"/>
      <path fill="#6ba2b8" opacity=".58" d="m140 88 42-14 35 19 41-21 75 35-71-21-4 9-40 1-27-8-7-8zm732 23 79-40 65 28-62-16-16 13-7-3z"/>
      <path fill="#161f48" d="M0 30 134 92 139 108 194 104 312 153 485 176 560 205 721 154 856 152 1035 83 1057 86 1200 4V300H0Z"/>
      <path fill="#0c1632" d="M0 93 106 124 201 138 231 161 342 175 514 226 687 209 820 174 903 160 1087 87 1200 68V300H0Z"/>
    </svg>
  </>;
}

function Synthwave() {
  return <>
    <Stars />
    <div className="synth-sun" />
    <svg className="synth-ridge" viewBox="0 0 1200 210" preserveAspectRatio="none">
      <path fill="#481268" stroke="#fd79af" strokeWidth="1.5" d="M-1 75 58 112 186 71 212 84 273 48 427 156 536 109 627 158 684 132 773 165 862 151 905 168 1042 96 1140 63 1201 76V218H-1Z" />
      <path fill="#250b49" stroke="#db4cde" strokeWidth="1.6" d="M-1 6 136 99 159 84 291 155 333 130 511 205 619 174 706 206 847 181 867 191 999 142 1029 150 1129 84 1201 51V218H-1Z" />
      <path fill="#8427a8" opacity=".66" d="M0 6 136 99 159 84 291 155 165 101 215 150 155 108 120 118ZM333 130 511 205 429 178 445 196ZM926 190 999 142 1029 150 998 151ZM1029 150 1129 84 1200 51 1158 84 1133 88 1107 124 1112 104Z" />
      <path fill="#170831" d="M0 68 108 144 202 174 338 185 439 210H0ZM882 210 1030 179 1104 142 1200 98V210Z" />
    </svg>
    <svg className="synth-grid" viewBox="0 0 1000 300" preserveAspectRatio="none">
      {Array.from({ length: 57 }, (_, i) => <line key={i} x1={500 + (i - 28) * 18} x2={500 + (i - 28) * 135} y2="300" />)}
      <g>
        {Array.from({ length: 18 }, (_, i) => <line key={i} y1={1.4 ** i} y2={1.4 ** i} x2="1000" />)}
      </g>
    </svg>
  </>;
}

function DigitalRain() {
  const rand = sequence(715);
  const alphabet = Array.from('0123456789ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎ');
  return Array.from({ length: 52 }, (_, i) => {
    const glyphs = Array.from({ length: 10 + Math.floor(rand() * 19) }, () => alphabet[Math.floor(rand() * alphabet.length)]);
    return (
      <span className="rain-column" key={i} style={{
        left: (i + rand()) * 100 / 52 + '%',
        fontSize: 10 + rand() * 6 + 'px',
        opacity: .14 + rand() * .34,
        animationDelay: -rand() * 23 + 's',
        animationDuration: 10 + rand() * 13 + 's',
      }}>{glyphs.join('\n')}</span>
    );
  });
}

// Keep drifting particles near the edges so the middle of the board stays clear.
function Motes() {
  const rand = sequence(316);
  return Array.from({ length: 22 }, (_, i) => {
    const inset = rand() ** 2 * 39 + 2;
    return (
      <i key={i} className="theme-mote" style={{
        left: (i % 2 ? inset : 100 - inset) + '%',
        width: 4 + rand() * 8 + 'px',
        animationDelay: -rand() * 19 + 's',
        animationDuration: 9 + rand() * 11 + 's',
      }} />
    );
  });
}

const scenes = {
  titans: lazy(() => import('./TitansScene.jsx')),
  oni: lazy(() => import('./OniScene.jsx')),
  club: lazy(() => import('./club/ClubScene.jsx')),
  phantom: lazy(() => import('./PhantomScene.jsx')),
  allin: lazy(() => import('./AllInScene.jsx')),
  venom: () => <div className="theme-print venom-snake" />,
  bite: () => <div className="theme-print bite-lips" />,
  censor: () => <div className="theme-print censor-eye" />,
  cat: CatScene,
  aurora: Aurora,
  synth: Synthwave,
  matrix: DigitalRain,
  anime: lazy(() => import('./AnimeStage.jsx')),
};

export default memo(function ThemeScene({ theme, paused, visible = true, footer }) {
  const Scene = scenes[theme];
  const framed = theme === 'titans' || theme === 'club';
  useEffect(() => {
    if (!framed || !visible) return;
    const dock = footer?.current;
    const panel = dock?.closest('.canvas-panel');
    if (!panel) return;
    // Keep the welcome card and artwork above the toolbar as its rows wrap.
    const measure = () => panel.style.setProperty('--scene-dock', dock.offsetHeight + 24 + 'px');
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(dock);
    return () => {
      observer.disconnect();
      panel.style.removeProperty('--scene-dock');
    };
  }, [footer, framed, visible]);

  if (!Scene || (theme === 'anime' && !visible)) return null;
  return (
    <div className={framed ? 'theme-scene theme-framed' : 'theme-scene'} aria-hidden="true">
      <Suspense fallback={null}>
        {['oni', 'club', 'phantom', 'allin'].includes(theme) && <Motes />}
        <Scene paused={paused} footer={footer} />
      </Suspense>
    </div>
  );
});
