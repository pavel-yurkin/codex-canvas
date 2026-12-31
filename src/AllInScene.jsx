import { useId } from 'react';
import './all-in-scene.css';

const suits = {
  spade: 'M0-12C-4-6-11-4-11 2C-11 8-5 10-1 5Q-1 10-5 12H5Q1 10 1 5C5 10 11 8 11 2C11-4 4-6 0-12Z',
  diamond: 'M0-13 9 0 0 13-9 0Z',
  heart: 'M0-6C-8-17-23-4 0 12C23-4 8-17 0-6Z',
};

function Ace({ suit, paper, ink, foil, children }) {
  return (
    <g className={'allin-ace allin-' + suit}>
      <rect x="144" y="71" width="192" height="276" rx="14" fill="#001512" opacity=".8" />
      <rect x="147" y="66" width="186" height="272" rx="12" fill={paper} stroke={foil} strokeWidth="4" />
      <path d="M156 144V329H276L285 320H195L165 290V135ZM324 260V75H204L195 84H285L315 114V269Z"
        fill="none" stroke={foil} strokeWidth="2" />
      <path d="M179 148V285L202 306H286M301 256V119L278 98H194" fill="none" stroke={foil} />
      {[0, 180].map(angle => (
        <g key={angle} fill={ink} transform={`rotate(${angle} 240 202) translate(171 97)`}>
          <path fillRule="evenodd" d="M-14 13V10H-11L-2-15H3L12 10H15V13H1V10H5L3 5H-5L-7 10H-3V13ZM-4 1H2L-1-8Z" />
          <path d={suits[suit]} transform="translate(0 29) scale(.92)" />
        </g>
      ))}
      {children ?? <path d={suits[suit]} transform="translate(240 202) scale(5.1)" fill={ink} />}
    </g>
  );
}

function Chip({ foil, enamel }) {
  return <>
    <circle r="60" cy="10" fill="#95521f" stroke="#281e0b" strokeWidth="3" />
    <circle r="60" cy="6" fill={foil} />
    <circle r="60" fill={enamel} stroke={foil} strokeWidth="4" />
    <g className="allin-spin">
      <circle r="52" stroke={foil} strokeWidth="12" fill="none" pathLength="120" strokeDasharray="5 7" />
      <circle r="41" fill={foil} stroke="#5d3517" strokeWidth="2" />
      <circle r="35" fill="none" stroke={enamel} strokeWidth="2" />
      <path fill={enamel} transform="scale(2.15)" d={suits.spade} />
    </g>
  </>;
}

function Heartbreaker({ foil, clip }) {
  return <>
    <g transform="translate(240 202) rotate(-13)">
      <path stroke={foil} strokeWidth="2.5" fill="none" d="M-71 6H68M-55-39 54 46M-60-16 60 26M-27-58 24 68M2-68V74M28-59-28 68M60-20-64 32M-36 56 41-47"/>
      <path fill={foil} stroke="#39250e" strokeWidth="2" d="M-13 32-64 68-34 11Z" />
      <path fill="#fff9dc" d="M-64 68-21 16-14 23Z" />
      <path fill="#c0163c" stroke={foil} strokeWidth="3" d="M0-28C-46-76-96-4 0 55C96-4 46-76 0-28Z" />
      <path fill="#ff4260" d="M0-26Q-27-58-49-24L-9-5 0 52 6-7 51-17Q44-57 0-26Z" />
      <path fill="#780e29" d="M-48-20-8-3 0 52ZM51-16 30 17 0 52 8-5Z" />
      <path fill="#ffafa3" d="M-43-24Q-36-42-17-36L-32-31ZM8-25Q26-45 41-29L23-30Z" />
      <g transform="rotate(42)">
        <ellipse cy="-10" rx="19" ry="5" fill="#750d28" />
        <path fill={foil} stroke="#2b2319" strokeWidth="2" d="M-11-54V-10H11V-54L5-60V-90H-5V-60Z" />
        <path fill="#fffee6" d="M0-52H9V-10H0Z" />
        <path fill="none" stroke={foil} strokeWidth="7" strokeLinecap="round" d="M-21-60Q0-49 21-60" />
        <circle cy="-92" r="10" fill="#f43152" stroke={foil} strokeWidth="4" />
      </g>
    </g>
    <g clipPath={clip}>
      <path className="allin-gleam" fill="#fffcd9" opacity=".24" d="M-30 65H8L111 338H73ZM21 65H31L134 338H124Z" />
    </g>
  </>;
}

export default function AllInScene() {
  const id = useId();
  const foil = `url(#${id}-foil)`;
  return <>
    <svg className="allin-corner" viewBox="0 0 360 360" fill="none" stroke="#fdd182" strokeWidth="1.5">
      <path d="M22 358V69L69 22H358M35 313V32H313M9 273V91L91 9H273M15 50H50V15H15Z" />
      <path d="M22 205L205 22M22 212L212 22M35 114L114 35" />
      <g transform="translate(83 83) rotate(-45) scale(1.7)">
        <path d={suits.spade} fill="#fdd182" stroke="none" />
      </g>
    </svg>
    <svg className="theme-print allin-art" viewBox="0 0 480 480" strokeLinejoin="round">
      <defs>
        <linearGradient id={id + '-foil'} x2=".87" y2=".5">
          <stop stopColor="#af6323" /><stop offset=".22" stopColor="#ffde88" />
          <stop offset=".35" stopColor="#fffada" /><stop offset=".62" stopColor="#d99537" />
          <stop offset=".79" stopColor="#ffefae" /><stop offset="1" stopColor="#fcaf47" />
        </linearGradient>
        <clipPath id={id + '-card'}><rect x="149" y="68" width="182" height="268" rx="10" /></clipPath>
      </defs>
      <g fill={foil}>
        {[-66, -58, -50, -42, -34, -26, -18, 18, 26, 34, 42, 50, 58, 66].map(angle =>
          <path key={angle} transform={`rotate(${angle} 240 247)`} d="M235 180 240 23 245 180Z" />)}
      </g>
      <Ace suit="spade" paper="#fff3d4" ink="#082e26" foil={foil} />
      <Ace suit="diamond" paper="#a61637" ink="#fff3d4" foil={foil} />
      <Ace suit="heart" paper="#072e26" ink="#ff4764" foil={foil}>
        <Heartbreaker foil={foil} clip={`url(#${id}-card)`} />
      </Ace>
      <g transform="translate(380 75) rotate(34) scale(.64)">
        <g className="allin-flip"><Chip foil={foil} enamel="#a61637" /></g>
      </g>
      <g transform="translate(129 341) rotate(-26) scale(1.13)">
        <g className="allin-float"><Chip foil={foil} enamel="#076755" /></g>
      </g>
      <g transform="translate(231 401) rotate(21) scale(.72)">
        <g className="allin-flip allin-late"><Chip foil={foil} enamel="#ac1731" /></g>
      </g>
      {[[117, 83, .8], [313, 366, .7], [58, 280, 1], [402, 295, .57]].map(([x, y, scale], i) =>
        <g key={x} transform={`translate(${x} ${y}) scale(${scale})`}>
          <path className="allin-glint" style={{ animationDelay: -1.1 * i + 's' }} fill="#ffefb1"
            d="M0-37C3-5 4-4 24 0C4 3 3 6 0 37C-3 6-4 3-24 0C-4-4-3-5 0-37Z" />
        </g>)}
    </svg>
  </>;
}
