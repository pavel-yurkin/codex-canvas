import cat from './cat.svg';

function Saucer() {
  return (
    <svg className="cat-saucer" viewBox="0 0 300 210" fill="#161126" stroke="#161126" strokeWidth="4" strokeLinejoin="round">
      <g transform="rotate(12 140 118)">
        <g fill="none" strokeWidth="12">
          <path stroke="#ff5c9e" d="M206 101Q264 107 342 35" />
          <path stroke="#ff9a29" d="M206 113Q264 119 342 47" />
          <path stroke="#ffe650" d="M206 125Q264 131 342 59" />
          <path stroke="#52f2cb" d="M206 137Q264 143 342 71" />
          <path stroke="#9e70ff" d="M206 149Q264 155 342 83" />
        </g>
        <ellipse cx="136" cy="151" rx="70" ry="31" fill="#6641da" />
        <ellipse cx="136" cy="169" rx="41" ry="15" fill="#ff68b7" />
        <ellipse cx="136" cy="175" rx="26" ry="6" fill="#ffe763" stroke="none" />
        <ellipse cx="136" cy="135" rx="109" ry="34" fill="#9673ff" />
        <ellipse cx="136" cy="125" rx="107" ry="25" fill="#e1dcff" />
        <path fill="#59ded9" d="M58 123C59-15 213-15 214 123Q143 151 58 123Z" />
        <path fill="#a5fff6" stroke="none" d="M68 113C72 40 127 1 173 35Q137 30 92 126Z" />
        <image href={cat} x="73" y="34" width="126" height="107" />
        <path stroke="#fff" strokeWidth="6" strokeLinecap="round" fill="none" d="M78 69Q84 50 103 39M74 81l-1 5" />
        <path fill="#ffab31" d="M77 134C77 113 113 113 113 136C113 154 77 154 77 134ZM159 136C159 113 195 113 195 134C195 154 159 154 159 136Z" />
        <path strokeWidth="3" d="M89 136v11M100 136v11M171 136v11M182 136v11" />
        {[[-76, 151], [-36, 159], [0, 161], [36, 159], [76, 151]].map(([x, y]) =>
          <ellipse key={x} cx={136 + x} cy={y} rx="7" ry="5" strokeWidth="2.5" fill="#ffeb50" />)}
      </g>
      <path className="cat-heart" fill="#ff61a6" d="M17 56V37h6v-6h13v6h6v-6h13v6h6v19h-6v6h-6v6h-6v6h-8v-6h-6v-6h-6v-6Z" />
      <path fill="#ffe76c" strokeWidth="2" d="M214 17l5 13 13 5-13 5-5 13-5-13-13-5 13-5Z" />
    </svg>
  );
}

function CursorHunter() {
  return (
    <svg className="cat-hunter" viewBox="0 0 260 248" fill="#20192f" stroke="#110c22" strokeLinejoin="round" strokeWidth="5">
      <g transform="translate(21 0) rotate(-16 50 140)">
        <path fill="#271c41" stroke="#e8dbff" d="M-82 223Q-47 201-31 172Q-55 163-20 98L-9 35Q-5 29 27 68Q47 64 68 70L112 47Q119 44 110 112C139 154 94 174 75 182Q68 211-64 252Z" />
        <path fill="#ffeaf2" stroke="none" d="M-45 220Q42 212 30 173C-5 149 42 122 73 143Q95 155 68 183Q72 198-22 226Z" />
        <path fill="#ff80bb" stroke="none" d="M-5 55L-10 91L14 76ZM104 62L82 78L101 93Z" />
        {[23, 80].map(x => (
          <g key={x}>
            <circle cx={x} cy="115" r="26" fill="#fff494" />
            <g className="cat-pupil" fill="#110c22" stroke="none">
              <ellipse cx={x + 7} cy="111" rx="16" ry="20" />
              <circle cx={x + 12} cy="101" r="5" fill="#fff" />
              <circle cx={x + 3} cy="119" r="2" fill="#fff" />
            </g>
          </g>
        ))}
        <path fill="#ff7cb2" strokeWidth="3" d="M45 138Q51 136 57 138L51 145Z" />
        <path fill="none" strokeWidth="4" strokeLinecap="round" d="M39 147Q45 155 51 145Q57 155 63 147" />
        <path stroke="#ff8abb" strokeWidth="5" strokeLinecap="round" d="M6 144l7-1M89 144l7 1" />
      </g>
      <g className="cat-paw">
        <path fill="#271c41" stroke="#e8dbff" d="M-14 228Q104 196 119 137Q108 111 121 105Q115 85 134 85Q146 67 159 86Q178 87 169 105Q177 124 157 137Q145 214-9 260Z" />
        <g fill="#ff91c4" stroke="none">
          <path d="M137 110C143 100 149 105 151 113Q158 125 147 125Q142 123 135 126C124 126 127 114 137 110Z" />
          <ellipse cx="130" cy="99" rx="4" ry="6" /><ellipse cx="146" cy="93" rx="5" ry="7" /><ellipse cx="161" cy="101" rx="4" ry="6" />
        </g>
      </g>
      <g className="cat-pointer">
        <path fill="#ff62b3" stroke="#fff4fc" strokeWidth="4" d="M176 14v56l14-13 10 23 13-6-10-22h20Z" />
        <path stroke="#ffed6b" strokeWidth="5" strokeLinecap="round" d="M166 11l-4-7M158 22l-10-4M159 34l-8 5" />
      </g>
    </svg>
  );
}

export default function CatScene() {
  return <>
    <svg className="cat-sky" width="100%" height="100%">
      <defs>
        <pattern id="cat-stars" patternUnits="userSpaceOnUse" width="394" height="328">
          <path fill="#ffe67d" d="M66 51l2 9 8 2-8 2-2 9-2-9-8-2 8-2Z" />
          <path fill="#8cffe8" d="M292 234l2 6 6 2-6 2-2 7-2-7-6-2 6-2Z" />
          <path stroke="#ff98cc" strokeWidth="2" d="M208 109v11m-5-5h10M116 241v6m-3-3h6" />
          <path stroke="#ecdaff" strokeWidth="3" strokeLinecap="round" d="M18 224h0M247 32h0M142 166h0M342 139h0M181 287h0" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#cat-stars)" />
    </svg>
    <Saucer />
    <CursorHunter />
  </>;
}
