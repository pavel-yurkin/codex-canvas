// Local coordinates are shared by the front and back of the head. The dance
// controller rotates the loose hair at the ties and switches the eyelids.
const ink = '#261338';
const hair = 'var(--hair)';
const light = 'var(--hair-light)';
const dark = 'var(--hair-dark)';
const pop = 'var(--theme-pop)';
const sides = ['left', 'right'];

function TwinTail() {
  return <>
    <path fill={hair} d="M47-40C92-60 114-11 110 33S74 123 119 141Q88 148 76 119Q78 141 94 163C47 154 33 115 56 70S82 1 43-12Z" />
    <path fill={dark} stroke="none" d="M49-30C98-21 87 27 68 67S58 144 90 160C43 149 39 111 59 70Q96 1 46-13ZM99 64Q78 135 116 141Q97 147 84 128T99 64" />
    <path d="M68-24Q119-5 80 77Q66 106 76 119M92 162Q42 145 77 63" strokeWidth="1.5" />
    <path d="M76-34C108-30 118 16 95 55Q112 1 76-34M71 80Q50 121 72 142Q42 124 71 80" fill={light} stroke="none" />
    <path d="M101 26Q119 90 82 106Q126 95 112 32" strokeWidth="1.4" />
    <path d="M80-22Q102-10 110 9L90 12Q91 0 80-22M65 111L74 109 73 123 66 119Z" fill={light} stroke="none" opacity=".8" />
  </>;
}

function Ponytail() {
  return <>
    <path fill={hair} d="M42-42C53-81 101-83 116-54C136-14 90 49 137 74Q112 78 98 57Q108 78 129 88C98 95 68 84 62 47L67 69C26 30 88-22 42-42Z" />
    <path fill={dark} stroke="none" d="M48-44Q81-56 70-12T67 51Q65 22 78 5Q64 75 119 89Q71 94 62 42L64 63Q45 44 59 1Q72-34 46-41M107-10Q98 48 134 74Q97 71 96 24Z" />
    <path d="M58-45C119-57 46 63 120 86M98 57Q82 20 106-39Q110-53 93-64M114-39C151 4 100 53 155 64" strokeWidth="1.7" />
    <path fill={light} stroke="none" d="M57-56Q99-89 114-50Q94-68 57-56M83-44Q101-46 105-37L97-17 95-28 85-22ZM74 43Q84 73 105 82Q80 78 74 43" />
    <path fill={pop} d="M50-49C82-60 125-14 106 31Q106-21 50-37Z" strokeWidth="1.6" />
    <path fill="#ffffff" stroke="none" d="M97-56 100-48 109-45 100-42 97-33 94-42 85-45 94-48Z" />
  </>;
}

function Bob({ streak }) {
  return <>
    <path fill={hair} d="M42-48C76-30 53 27 83 42Q74 46 65 42L77 54Q61 70 33 62L42 69Q21 68 14 57Z" />
    <path fill={dark} stroke="none" d="M53-28Q56 28 71 54L56 52 62 59Q37 66 27 54L47-33Z" />
    {streak && <path fill={pop} d="M56-10Q58 40 77 54Q58 53 47 32Z" strokeWidth="1.6" />}
    <path d="M59 13Q69 51 84 49" strokeWidth="1.3" />
    <path d="M65 22Q70 39 78 42Q70 43 65 38Z" stroke="none" fill={light} />
  </>;
}

export function AnimeHair({ variant }) {
  return (
    <g fill={dark}>
      <path d="M-54-24C-71 8-46 56-23 59L-26 52Q-11 67 18 58L14 54Q43 60 56 25Q68-11 42-40Z" />
      {sides.map(side => (
        <g key={side} data-dance={'lock-' + side} fill="none">
          <g transform={side === 'left' ? 'scale(-1 1)' : undefined}>
            {variant === 'pink' && <TwinTail />}
            {variant === 'aqua' && side === 'left' && <Ponytail />}
            {variant === 'aqua' && side === 'right' && (
              <path d="M37-33C70-18 50 42 79 48Q67 54 56 43L63 55Q50 56 34 39Z" fill={dark} />
            )}
            {variant === 'gold' && <Bob streak={side === 'left'} />}
          </g>
        </g>
      ))}
    </g>
  );
}

const iris = {
  aqua: ['#165297', '#04c6df', '#b6ff92'],
  pink: ['#6b30a8', '#5165fc', '#69f9ff'],
  gold: ['#a02674', '#fc4984', '#ffbd52'],
};

function Eye({ side, variant }) {
  const [shadow, mid, glow] = iris[variant];
  const mirror = side === 'left' ? -1 : 1;
  return (
    <g transform={`scale(${mirror} 1)`} fill={ink} stroke="none">
      <path d={variant === 'gold' ? 'M8-9Q26-18 40-9Q25-13 10-6Z' : 'M8-7Q13-13 25-14Q31-14 40-9Q30-12 24-11L10-6Z'} />
      <g data-dance={'eye-' + side} transform={variant === 'aqua' ? 'translate(0 1) scale(1 .9)' : variant === 'gold' ? 'rotate(6 22 5)' : undefined}>
        <path fill="#fffdfb" d="M9 10Q18-3 36 2Q32 17 9 10Z" />
        <path fill="#cea2c8" d="M9 10Q17-3 36 1L33 6Q22 1 9 10" />
        <path d="M15 5C16-1 29-3 29 4C29 16 13 16 15 5Z" />
        <path fill={shadow} d="M16 5Q17 0 28 2Q29 11 22 11Q16 11 16 5" />
        <path fill={mid} d="M16 5Q21 8 28 5C27 15 16 13 16 5" />
        <path fill={glow} d="M17 7Q23 11 27 7C26 12 18 13 17 7" />
        <ellipse cx="22" cy="5" rx="3.3" ry="4.3" />
        <path d="M8 11Q14-1 24-1L32-1 36-4 35-1 42-4 37 2 41 2 33 7 32 4Q20 0 8 11" />
        <path d="M23 13Q31 10 34 6Q33 12 23 13M12 3Q20-7 32-4Q20-5 12 3" fill="#9d4869" />
        <g fill="white" transform={mirror === -1 ? 'translate(44 0) scale(-1 1)' : undefined}>
          <ellipse cx="18" cy="4.8" rx="2.1" ry="1.7" />
          <circle cx="25" cy="9" r="1" />
        </g>
      </g>
      <g data-dance={'blink-' + side} visibility="hidden">
        <path d="M9 8Q18 7 29 4L37 0 35 4 41 2Q34 10 23 10Z" />
        <path d="M13 3Q20-2 32 0Q24-3 13 2Z" fill="#c46978" />
      </g>
    </g>
  );
}

function Expression({ variant }) {
  return (
    <g fill="var(--skin)" strokeWidth="2.5">
      <path d="M-49-16Q-48 12-39 29C-32 40-9 58 0 58S33 39 39 29Q49 12 49-16Q40-60-8-56Q-43-54-49-16Z" />
      <path fill="var(--blush)" opacity=".29" stroke="none" d="M-48-15-41 19-32-14-19-9 3-14 11-21 19-14 26-18 40-5 44 14 48-13 12-50-36-44Z" />
      {sides.map(side => <Eye key={side} side={side} variant={variant} />)}
      <g stroke="none" fill="var(--blush)">
        <path opacity=".34" d="M-43 12Q-36 17-17 19Q-37 25-43 12M43 12Q36 17 17 19Q37 25 43 12" />
        <path d="M2 9Q1 15-3 20L2 24-1 20Z" fill="#cd7469" />
        <path d="M-3 20-1 22" stroke="#984d55" strokeWidth="1.4" />
        <g transform={variant === 'aqua' ? 'rotate(-8 0 33)' : undefined}>
          <path d="M-11 32Q-6 32-3 31L0 32 3 31 12 32Q1 45-11 32" fill="#ef727b" />
          <path d="M-12 31Q0 37 12 31Q3 40-12 31" fill="#8a344b" />
          <path d="M-12 31Q0 37 12 31" stroke="#661e40" strokeWidth="1.7" fill="none" />
          <path d="M-2 37H2" stroke="#ffdad5" strokeWidth="1.2" />
        </g>
      </g>
      {variant === 'aqua' && <circle cx="-24" cy="23" r="1.55" fill={ink} stroke="none" />}
    </g>
  );
}

function HairCuffs() {
  return sides.map(side => (
    <g key={side} transform={side === 'left' ? 'scale(-1 1)' : undefined}>
      <path d="M36-45 54-57Q68-44 66-29L53-19Z" fill={ink} />
      <path d="M50-53Q63-43 62-27" stroke="#ffcc5d" strokeWidth="5" />
      <path d="M54-48Q58-44 60-37" stroke="#fffbce" />
    </g>
  ));
}

function Headphones() {
  return <>
    <path d="M-65 3C-79-98 77-98 65 3" strokeWidth="10" />
    <path d="M-65 3C-79-98 77-98 65 3" stroke={pop} strokeWidth="5.5" />
    {sides.map(side => (
      <g key={side} transform={side === 'left' ? 'scale(-1 1)' : undefined}>
        <rect x="49" y="-13" width="23" height="43" rx="11" fill="#573e85" />
        <path d="M62-11C81-23 84 26 65 25Q57 17 62-11Z" fill={ink} />
        <path d="M68-9Q74 2 70 20" fill="none" stroke="#adfff7" strokeWidth="4" />
        <path d="M73 1h3m-3 6h3" stroke={pop} />
      </g>
    ))}
  </>;
}

function PinkFringe() {
  return <>
    <path fill={hair} d="M-41 9Q-44 38-59 70Q-55 43-59 23C-72-47-43-70-7-72Q27-77 49-54C65-39 66-15 58 24Q51 49 67 62Q47 57 42 36L41 6Q42-13 29-29Q32-17 37-12Q15-24 11-44Q4-18-15-12Q-9-21-9-34Q-18-12-36-10Q-25-20-24-31Q-43-18-41 9Z" />
    <path stroke="none" fill={dark} d="M-50 13Q-51-7-36-23Q-50-14-51 8L-52 31Q-52 47-55 57Q-46 36-50 13M44-6Q44-20 27-35Q46-25 46 0Q42 47 62 57Q41 43 44-6M-3-47Q-1-29-12-15Q3-23 4-41L-1-52Z" />
    <path d="M-8-51Q-20-45-24-31M20-53Q37-44 40-30M-49-33Q-57-14-54 11M52-31Q62-18 52 16Q46 35 55 42M8-59Q9-53 11-44" strokeWidth="1.55" />
    <path fill={light} stroke="none" d="M-53-36C-39-56-20-62-4-61L-12-52-19-49-17-53-29-45-30-50-37-40-45-41ZM-6-53Q0-60 8-59L17-52 14-49 6-51 9-46 0-51ZM25-57Q40-53 46-42L38-44 38-41 27-49 27-46 21-51ZM-46 3Q-48 23-58 35L-54 21-56 21-53 2ZM48-1 49 23 54 16 53 24 58-7Z" />
    <path stroke={ink} strokeWidth="7" d="m43-29 13 6m-15 2 13 6" />
    <path stroke={pop} strokeWidth="3.5" d="m43-29 13 6m-15 2 13 6" />
  </>;
}

function AquaFringe() {
  return <>
    <path fill={hair} d="M-47 56Q-64 25-61-11C-57-65-17-75 7-69C45-62 62-38 61-10Q57 17 57 41L52 33 49 49Q41 35 42 3Q43-8 34-19L40-7Q24-14 17-30Q7-6-11 0Q-5-6-3-18Q-19-1-38 0Q-26-8-25-16Q-42-5-41 19Q-41 41-53 66Z" />
    <path fill={dark} stroke="none" d="M-57 5Q-55-29-22-37Q-50-21-46 3L-48 38-54 27-50 47ZM26-42Q37-40 48-22Q54-6 50 19L49 39Q43 30 44-8L42-18ZM25-50Q12-16-5-5L1-20Q14-29 25-50M9-56Q-7-12-32-3Q-4-12 9-56" />
    <path d="M25-50Q15-36 17-30M30-52Q49-36 52-14M-50-26Q-41-40-19-45M-5-52Q-13-29-38-16M-44 24Q-35 47-56 58" strokeWidth="1.6" />
    <path fill={light} stroke="none" d="M-55-30Q-33-61 7-60L2-48-9-42-7-50-22-39-17-51-39-34-37-40ZM11-58 21-55 12-45 11-50 4-46ZM28-54Q49-43 52-27L42-32 42-28 32-41 30-38ZM-52 13-57 7-54 25-51 23-47 32-47 9ZM52 7 52 29 57 16 59-4Z" />
    <g transform="translate(-36 -24) rotate(-34)" strokeWidth="2">
      <path d="M-14-4H16L11 4H-18Z" fill="#423478" />
      <path d="M-11-1V1M-5-1V1M1-1V1" stroke="#cffff1" />
      <path d="M8-7 3 0H8L5 6 14-2H10L14-7Z" fill={pop} strokeWidth="1.2" />
    </g>
  </>;
}

function GoldFringe() {
  return <>
    <path fill={hair} d="M-45 43Q-64 27-63-8C-63-50-33-79 6-71Q49-69 60-29Q71 16 46 49Q41 34 42 2L38-19 38-12Q22-22 14-43C10-27-6-14-27-12L-17-21-37-12-36-24-42-1Z" />
    <path fill={dark} stroke="none" d="M-58-20Q-59-2-49 23L-41-20-42 6-46 38Q-61 21-58-20M42-42Q58-19 49 24L45 18 47 44Q66 9 53-23Z" />
    <path fill={pop} d="M-33-55Q-46-27-37-13L-28-18Q-38-28-24-59" strokeWidth="1.6" />
    <path d="M-11-48Q-18-43-20-26M7-49Q5-33-14-21M21-43Q25-27 31-23M33-40Q36-31 36-24" strokeWidth="1.45" />
    <path fill={light} stroke="none" d="M-47-34Q-30-58-8-56L-12-42-16-45-22-37-28-42-32-35-37-36-40-30ZM-6-54Q20-52 36-36L32-29 26-35 25-29 19-37 12-34 7-41 3-37-5-43ZM-53-7-52 10-48 6-47-9ZM50-9 50 17 56 6 54-7Z" />
    <path d="M36-37 48-45M41-31 53-39" stroke={ink} strokeWidth="6" />
    <path d="M36-37 48-45M41-31 53-39" stroke="#fffbee" strokeWidth="2.8" />
  </>;
}

export function AnimeFace({ variant }) {
  return (
    <g>
      {variant === 'pink' && <HairCuffs />}
      {variant === 'aqua' && <Headphones />}
      {sides.map(side => (
        <g key={side} transform={side === 'left' ? 'scale(-1 1)' : undefined}>
          <path fill="var(--skin)" d="M45 10C59-5 63 18 51 24L43 25Z" />
          {variant !== 'aqua' && <>
            <path d="M46 24 42 39 42 46" stroke="#ffc53d" />
            <path d="M42 35 47 43 42 56 37 43Z" fill={pop} strokeWidth="1.7" />
          </>}
        </g>
      ))}
      <Expression variant={variant} />
      {variant === 'pink' ? <PinkFringe /> : variant === 'aqua' ? <AquaFringe /> : <GoldFringe />}
    </g>
  );
}
