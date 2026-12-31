import { useId } from 'react';
import './phantom-scene.css';

function Hellfire({ flare, core, mirrored }) {
  return (
    <g transform={mirrored ? 'translate(500 0) scale(-1 1)' : undefined}>
      <g className="phantom-wing" style={{ animationDelay: mirrored ? '-1.5s' : '-.4s' }}>
        <path fill={flare} d="M239 417C30 390 88 298 30 242Q76 255 101 282C10 165 100 149 53 73C143 110 112 185 157 183Q117 130 173 83C151 163 226 91 239 223Z"/>
        <path fill="#4422d4" d="M143 341C102 278 1 270 24 174Q37 220 66 217C46 183 97 158 70 106C121 160 72 182 151 217Z"/>
        <path fill={core} d="M214 410Q108 388 79 298Q113 332 129 331C128 271 55 274 42 213C57 236 84 225 91 252C117 213 47 206 95 158C89 226 145 190 139 267L223 162Z"/>
        <path fill="#98faff" d="M163 350Q96 324 110 269C120 309 147 281 163 350ZM102 252C114 218 85 211 83 193Q134 219 102 252Z"/>
        <path fill="#292995" d="M192 388Q104 322 71 306C116 356 88 365 192 411Z"/>
        <path fill="#8273ff" d="M169 385C141 369 116 377 98 334C124 355 128 339 169 385Z"/>
        <path fill="#837bff" d="M93 267C48 236 52 276 28 216C61 260 65 219 93 267Z"/>
        <path fill="#bbfaff" d="M114 228Q98 211 97 195Q124 211 114 228Z"/>
      </g>
      <g className="phantom-crest" style={{ animationDelay: mirrored ? '-.12s' : '-1.34s' }}>
        <path fill={flare} d="M228 197Q69 158 133 36Q135 96 181 100Q171 77 191 49C181 107 239 68 228 197Z"/>
        <path fill={core} d="M222 189C183 152 125 165 128 89Q146 126 186 122Q179 117 181 96C202 123 217 98 222 189Z"/>
      </g>
      <path className="phantom-cinder" style={{ animationDelay: mirrored ? '-1.2s' : '-.94s' }}
        fill="#945aff" d="M62 205C18 173 57 152 31 116Q74 142 62 205Z"/>
      <path className="phantom-cinder" style={{ animationDelay: mirrored ? '-.58s' : '-1.5s' }}
        fill="#51eaff" d="M109 139Q81 105 93 86Q114 111 109 139Z"/>
    </g>
  );
}

function SkullSide({ mirrored, glow }) {
  return (
    <g transform={mirrored ? 'translate(500 0) scale(-1 1)' : undefined}>
      <path fill="#5365c4" d="M243 337L199 307L163 313L136 265L143 224L200 232L247 294Z"/>
      <path fill="#39499a" d="M247 455L212 440L175 387L157 312L185 317L203 365L247 392Z"/>
      <path fill="#0b1139" d="M244 294L211 327L209 353L187 375L169 329L188 308L157 304L143 270L161 221L214 237Z"/>
      <path fill="#132252" d="M145 260L129 223Q141 145 216 135L174 192L196 217L176 212L201 233L169 249L161 241Z"/>
      <path fill="#8299ed" d="M159 246Q118 184 197 145Q163 170 158 205L183 208L174 211L196 228Z"/>
      <path fill="#e1fcff" d="M150 225Q134 187 179 158Q148 190 150 225Z"/>
      <path fill="#7293e0" d="M228 204L250 252L250 281L229 258L176 232L156 212L177 221L163 204L180 207L204 227L190 206L222 225Z"/>
      <path fill="#ebffff" d="M164 213L189 226L174 211L220 236L206 218L239 245L244 262L232 260Z"/>
      <path fill="#060b28" d="M246 272Q225 322 172 297Q142 276 163 228Q194 248 229 258L248 265L230 278Z"/>
      <path fill="#355dc1" d="M169 245Q156 282 187 292L171 282L174 264L190 266Z"/>
      <g className="phantom-soul">
        <path fill={glow} d="M153 240H244V310H153Z"/>
        <path fill="#21cdff" d="M234 273C192 311 182 263 175 245Q198 267 234 273Z"/>
        <path fill="#f3ffff" d="M226 274Q197 287 191 262Z"/>
      </g>
      <path fill="#718de0" d="M143 273L171 303L204 307L225 297L206 326L185 339L174 369L135 330L132 309L146 290Z"/>
      <path fill="#c6f3ff" d="M143 287L161 304L184 315L211 311L198 322L161 327L171 319L139 321L151 302Z"/>
      <path fill="#f2ffff" d="M143 318L153 306L176 316Z"/>
      <path fill="#272f75" d="M143 328L180 328L170 337L171 355Z"/>
      <path fill="#050b27" d="M155 325L190 321L173 326L172 330ZM170 300L196 309L185 309Z"/>
      <path fill="#192855" d="M185 353L203 333L211 310L248 276L250 435L210 412L198 381Z"/>
      <path fill="#adc4fd" d="M211 327L249 279L242 315L227 341L232 351L216 365L221 352L207 361L213 344L199 352Z"/>
      <path fill="#e2fcff" d="M230 305L245 288L228 333L214 342Z"/>
      <path fill="#0b1030" d="M179 355L191 335L206 368L219 356L236 359L250 352V438L203 414Z"/>
      <path fill="#cdeeff" d="M247 362L233 365L235 391L247 398ZM229 364L218 366L222 389L231 392ZM214 365L204 372L209 387L218 389ZM200 370L193 358L200 384L206 387Z"/>
      <path fill="#7892de" d="M247 421L237 418L236 396L247 403ZM232 415L223 410L222 394L232 398ZM219 408L211 402L210 391L218 394Z"/>
      <path fill="#4d5bb0" d="M182 387L169 350L193 366L215 412L250 421V466L214 441Z"/>
      <path fill="#b9ddff" d="M174 357L189 371L201 402L223 426L208 418L225 445L203 421Z"/>
      <path fill="#e8ffff" d="M184 371L201 407L194 401Z"/>
      <path fill="#152660" d="M220 437L236 443L229 425L250 432V455Z"/>
      <g className="phantom-wisp" style={{ animationDelay: mirrored ? '-1.4s' : '-.29s' }}>
        <path fill="#602be1" d="M231 454C172 447 118 407 107 357Q129 385 170 389Q152 374 148 343C173 379 167 346 187 374C206 399 173 401 231 454Z"/>
        <path fill="#2fc5ff" d="M222 450Q165 434 139 386Q167 409 186 404Q165 387 172 373C207 398 174 407 222 450Z"/>
        <path fill="#d2ffff" d="M205 440Q170 420 166 410L185 417Z"/>
      </g>
    </g>
  );
}

export default function PhantomScene() {
  const id = useId();
  const flare = `url(#${id}-flare)`;
  const core = `url(#${id}-core)`;
  const glow = `url(#${id}-glow)`;
  return <>
    <svg className="phantom-trail" viewBox="0 0 440 500">
      <path fill="#6444ff" d="M0 72Q10 165 126 222T249 355Q233 281 184 237Q280 283 308 378Q328 425 432 453L440 500H0Z" />
      <path fill="#247dff" d="M0 118C40 212 99 206 130 282Q127 251 114 229Q162 243 201 328Q244 414 390 470L440 500H0Z" />
      <path fill="#70f4ff" d="M0 150C37 267 128 270 105 371Q128 350 112 310C171 358 98 418 294 499H0ZM75 174Q127 187 163 226Q103 201 75 174Z"/>
    </svg>
    <svg className="theme-print phantom-art" viewBox="0 0 500 500">
      <defs>
        <linearGradient id={id + '-flare'} x2="0" y2="1">
          <stop stopColor="#c395ff"/><stop offset=".28" stopColor="#8033ff"/>
          <stop offset=".7" stopColor="#4333ee"/><stop offset="1" stopColor="#102d8f"/>
        </linearGradient>
        <linearGradient id={id + '-core'} x2="0" y2="1">
          <stop stopColor="#abdfff"/><stop offset=".4" stopColor="#28d4ff"/><stop offset="1" stopColor="#064fda"/>
        </linearGradient>
        <radialGradient id={id + '-glow'}>
          <stop stopColor="#59ffff"/><stop offset=".43" stopColor="#1579ff" stopOpacity=".78"/>
          <stop offset="1" stopColor="#0865ff" stopOpacity="0"/>
        </radialGradient>
      </defs>
      <Hellfire flare={flare} core={core}/>
      <Hellfire flare={flare} core={core} mirrored/>
      <g className="phantom-crown">
        <path fill={flare} d="M213 169C179 107 271 86 244 6Q308 53 269 116Q295 111 302 76Q321 144 261 172Z"/>
        <path fill={core} d="M224 172C200 121 254 110 261 46C290 99 240 120 267 142L295 114L274 181Z"/>
      </g>
      <path fill="#badcff" stroke="#131344" strokeWidth="10" strokeLinejoin="round" d="M250 129Q134 125 129 225L142 269L132 311L135 330L176 373L182 387L212 438L250 466L288 438L318 387L324 373L365 330L368 311L358 269L371 225Q366 125 250 129Z"/>
      <path fill="#e6fcff" d="M175 178Q190 127 280 137L258 142L295 148Q232 141 193 174L204 159Z"/>
      <path fill="#7fa7ec" d="M244 235L207 183L233 203L229 181L250 201L276 180L269 204L299 187L250 246Z"/>
      <path fill="#0b1030" d="M244 289H256V451H244Z"/>
      <SkullSide glow={glow}/>
      <SkullSide glow={glow} mirrored/>
      <path fill="#071233" d="M250 295L235 334L235 348L250 335L265 348V334ZM319 146L293 172L300 171L281 193L303 176L313 186L308 175L322 170L304 168L330 152ZM187 178L201 189L196 197L213 214L192 201L194 191Z"/>
      <path fill="#180b4c" d="M250 157L266 183L250 222L234 183Z"/>
      <path fill={flare} d="M250 167L261 182L250 209L239 182Z"/>
      <path fill="#f8eeff" d="M250 167L253 180L260 182L253 185L250 196L247 185L239 182L247 180Z"/>
      <path fill="#84bcef" d="M235 436L250 441L265 436L250 459Z"/>
    </svg>
  </>;
}
