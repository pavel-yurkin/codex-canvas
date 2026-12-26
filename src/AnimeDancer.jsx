import { AnimeFace, AnimeHair } from './AnimeFace.jsx';

const sides = ['left', 'right'];
// Both layers share the pivot just under the chin.
const headPlacement = 'translate(0 22) scale(.5)';

function Boot() {
  return <>
    <path fill="var(--cloth)" d="M-11-18 10-19 14 4Q16 10 26 13Q34 16 31 27H-13L-14 8Z" />
    <path fill="var(--hair)" d="M-13 9-4 3 6 13 22 17 26 13Q33 16 31 26H-13Z" />
    <path fill="#fff6fe" d="M-14 23Q8 26 32 22V30Q24 35-14 33Z" />
    <path d="M1-7 11-9M2-1 13-3M5 5 15 3" stroke="#fffaff" strokeWidth="2" />
    <path d="M-8 12-4 14V19" stroke="var(--theme-pop)" strokeWidth="3" />
  </>;
}

function Leg({ side, variant }) {
  const highBoot = variant !== 'gold';
  const sign = side === 'left' ? -1 : 1;
  return (
    <g transform={`translate(${sign * 20} 188) scale(${sign} 1)`}>
      <g data-dance={'thigh-' + side}>
        <path fill="var(--skin)" d="M-19-3C-24 35-14 63-11 99Q-10 110 0 110Q11 110 11 98C13 72 26 27 18-3Z" />
        <path fill="var(--shade)" stroke="none" d="M-18 14Q-21 49-10 91L-7 88Q-9 58-10 39L18 29 18 12Z" />
        <path fill="var(--cloth)" d="M-20 1Q-9-24 17-11Q24 2 21 29L-20 38Z" />
        <path fill="var(--hair-dark)" stroke="none" d="M20 6 20 28 1 32Z" />
        <path stroke="var(--hair)" d="M-18 33 20 25M15 5 16 25" strokeWidth="4" />
        <g transform="translate(0 100)">
          <g data-dance={'knee-' + side}>
            <path fill="var(--skin)" d="M-11 0C-9 20-16 21-12 44Q-7 69-7 102H7Q8 71 13 45C18 23 10 18 11 0" />
            <path fill="var(--shade)" stroke="none" d="M-10-2Q-8 7 3 8L-5 12Q-10 33-5 58L-6 79Q-9 59-12 35Z" />
            {highBoot && <>
              <path fill="var(--cloth)" d="M-13 18Q0 21 13 14C19 36 11 48 10 89L-10 90Q-9 74-14 46Z" />
              <path fill="var(--hair-dark)" stroke="none" d="M11 20Q16 32 8 68L7 81 0 83Z" />
              <path fill="var(--hair)" d="M-14 14Q0 16 13 10L15 21Q3 26-15 24Z" />
              <path stroke="#fff" d="M10 31 7 52" />
            </>}
            <g transform="translate(0 100)">
              <g data-dance={'ankle-' + side}><Boot /></g>
            </g>
          </g>
        </g>
      </g>
    </g>
  );
}

function Arm({ side }) {
  const sign = side === 'left' ? -1 : 1;
  return (
    <g transform={`translate(${sign * 36} 82) scale(${sign} 1)`}>
      <g data-dance={'shoulder-' + side}>
        <path fill="var(--skin)" d="M-7-10Q2-17 10-9C16 1 9 44 8 61Q1 74-8 62L-11 11" />
        <path fill="var(--shade)" stroke="none" d="M-10 1Q-3 15-4 24L-7 60-10 26Z" />
        {side === 'left' && <path fill="var(--hair)" d="M-11 14Q0 18 12 13L12 22Q2 26-11 22Z" />}
        <g transform="translate(0 61)">
          <g data-dance={'elbow-' + side}>
            <path fill="var(--skin)" d="M-8-1Q-11 12-6 36L-6 59H6Q7 39 10 20Q12 6 8-1" />
            <path fill="var(--shade)" stroke="none" d="M-7 0-3 8-5 41Q-9 17-7 0" />
            <g transform="translate(0 58)">
              <g data-dance={'wrist-' + side}>
                <path fill="var(--skin)" d="M-7-1-10 11Q-11 17-6 18Q-3 23 2 20Q7 22 8 17Q13 17 11 10L7-1Z" />
                <path fill="var(--cloth)" d="M-8-1H8L11 10Q1 14-10 10Z" />
                <path fill="var(--skin)" d="M-9 6Q-15 10-10 14L-4 10Q-1 5-9 6Z" />
              </g>
            </g>
            <path fill="var(--cloth)" d="M-11 14 11 7 7 59H-7Z" />
            <path d="M-9 20 10 14M-7 52 7 51" stroke="var(--theme-pop)" strokeWidth="4" />
          </g>
        </g>
      </g>
    </g>
  );
}

function StageTop({ variant }) {
  return <>
    <path fill="var(--skin)" d="M-10 42H10L11 58Q12 63 36 69L39 84C29 98 33 115 26 132Q21 144 36 169H-36Q-21 144-26 132C-33 115-29 98-39 84L-36 69Q-12 63-11 58Z" />
    <path fill="var(--shade)" stroke="none" d="M-10 44 10 46 10 55-4 62-9 58ZM-28 116 29 111 25 126-17 127Q-23 142-17 152L-3 167H-32Q-21 145-24 132Z" />
    <path d="M-22 72-7 76M22 72 7 76M0 146V149" stroke="var(--shade)" strokeWidth="2" />
    {variant === 'aqua' ? <>
      <path fill="var(--cloth)" d="M-31 89Q-5 89 21 63L31 68 32 91Q36 105 27 119L-28 114Q-37 101-31 89Z" />
      <path fill="var(--hair)" d="M-32 99Q-2 103 29 70L31 83Q14 108-31 108Z" />
      <path stroke="white" d="M-27 92Q-3 93 19 73" />
    </> : variant === 'gold' ? <>
      <path fill="#fff9f9" d="M-13 59Q-16 76-31 89Q-36 101-28 116L0 122 28 116Q36 101 31 89Q16 76 13 59Z" />
      <path fill="var(--cloth)" d="M-12 66-6 81 0 89 6 81 12 66Z" />
      <path fill="var(--theme-pop)" d="M-32 97-13 113-28 116ZM32 97 13 113 28 116Z" />
    </> : <>
      <path d="M-23 66-26 97M23 66 26 97" strokeWidth="7" />
      <path d="M-23 66-26 97M23 66 26 97" stroke="var(--hair)" strokeWidth="3" />
      <path fill="var(--hair)" d="M-31 87Q0 94 31 87Q36 99 28 116H-28Q-36 99-31 87Z" />
      <path fill="var(--hair-dark)" stroke="none" d="M-32 99-12 112 6 114 28 104 27 115H-27Z" />
      <path d="M-24 94-8 96M-3 96H4" stroke="white" strokeWidth="3" />
    </>}
    <path fill="var(--cloth)" d="M-30 111Q0 117 30 111L28 122Q0 127-28 122Z" />
    <path stroke="var(--theme-pop)" d="M-26 117-6 119M6 119 26 117" />
    <path fill="var(--cloth)" d="M-12 57Q0 61 12 57V64Q0 67-12 64Z" />
    <path fill="var(--theme-pop)" d="M-5 63 0 60 5 63 0 71Z" />
  </>;
}

function Shorts() {
  return <>
    <path fill="var(--cloth)" d="M-33 161Q0 171 33 161Q42 178 40 193L14 198 0 207-14 198-40 193Q-42 178-33 161Z" />
    <path fill="var(--hair-dark)" stroke="none" d="M-35 171-15 177-39 190ZM35 171 15 177 39 190Z" />
    <path d="M-38 159Q0 168 38 159L40 173Q0 181-40 173Z" fill="#261338" />
    <path d="M-35 166-17 169M17 169 35 166" stroke="var(--hair)" strokeWidth="5" />
    <rect x="-10" y="163" width="20" height="13" rx="3" fill="var(--theme-pop)" />
    <path d="M-4 170H4M0 179V192L-4 196" />
    <g data-dance="sash">
      <path fill="var(--hair-dark)" d="M33 170Q51 181 56 216L39 207Z" />
      <path fill="var(--hair)" d="M34 166Q46 171 55 194T83 224L63 228Q43 216 41 194L28 174Z" />
      <path stroke="var(--hair-light)" strokeWidth="3" d="M40 178Q48 183 52 201" />
    </g>
  </>;
}

export default function AnimeDancer({ variant }) {
  return (
    <svg className={'anime-dancer dancer-' + variant} viewBox="-208 -128 416 558"
      fill="none" stroke="#261338" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round">
      <g data-dance="shadow">
        <ellipse cy="408" rx="123" ry="15" stroke="none" fill="var(--hair-dark)" opacity=".34" />
        <ellipse cy="408" rx="123" ry="15" stroke="var(--hair)" strokeWidth="3" />
      </g>
      <g data-dance="pelvis">
        <g data-dance="back">
          <g data-dance="hair"><g transform={headPlacement}><AnimeHair variant={variant} /></g></g>
        </g>
        {sides.map(side => <Leg key={side} side={side} variant={variant} />)}
        <g data-dance="torso">
          <StageTop variant={variant} />
          <Shorts />
          {sides.map(side => <Arm key={side} side={side} />)}
          <g data-dance="head"><g transform={headPlacement}><AnimeFace variant={variant} /></g></g>
        </g>
      </g>
    </svg>
  );
}
