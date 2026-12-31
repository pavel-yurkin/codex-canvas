import './oni-scene.css';

// Draw in the near eye's coordinates. The far eye is foreshortened at the bridge.
function OniEye({ far = false }) {
  return (
    <g transform={far ? 'translate(202 229) scale(-.76 .92)' : 'translate(231 229)'}>
      <path d="M-2-9Q34-45 75-28Q30-35-2-9" fill="#af5565" />
      <path d="M1 7Q28-16 66-11Q48 25 1 7" fill="#ba374c" />
      <g className="oni-lid">
        <path d="M0 5Q19-19 64-14Q48 22 0 5" fill="#fff9f1" />
        <g clipPath="url(#oni-sclera)">
          <path d="M0-30H75V-2Q38-9 0 6Z" fill="#c997a6" />
          <g className={far ? 'oni-gaze-far' : 'oni-gaze'}>
            <g transform={far ? 'translate(36 -5)' : 'translate(27 -5)'}>
              <ellipse rx="16" ry="18" fill="url(#oni-iris)" stroke="#460d28" strokeWidth="2" />
              <path d="M0-15L4-3 0 11-4-3Z" fill="#1d061a" />
              <path d="M-11 5Q0 14 11 5Q1 19-11 5" fill="#ffe280" />
              <circle cx={far ? 8 : -8} cy="-4" r="3.3" fill="white" />
              <circle cx={far ? -9 : 9} cy="3" r="1.7" fill="#ffefdf" />
            </g>
          </g>
        </g>
        <path fill="#240e23" d="M-2 8Q11-18 46-19Q66-18 73-25L69-18 80-21 62-8 49 2 56-10Q24-16-2 8"/>
        <path fill="#9c0f35" d="M33-20Q69-21 78-36L70-23 84-26 67-17Q53-21 33-20"/>
      </g>
      <path d="M0 6Q30 18 57 1Q38 18 0 6M44 9L55 7 50 6Z" fill="#361326" />
      <path d="M52 14L74 2 58 16 70 11 45 32 54 18 39 22Z" fill="#de2246" />
    </g>
  );
}

function OniPortrait() {
  return <>
    {/* Wind lifts the loose hair behind the shoulders. */}
    <g className="oni-mane">
      <path fill="#302039" stroke="#1b1024" strokeWidth="4"
        d="M118 160Q138 56 258 72C402 70 382 229 424 262Q442 285 484 272Q470 296 419 292Q429 349 496 326Q475 381 391 364L443 407 275 422Q112 457 33 368Q85 378 89 295Q65 312 30 302C99 282 78 213 118 160"/>
      <path fill="url(#oni-shadow)" d="M300 116C432 152 344 318 482 292Q444 310 416 294Q428 337 473 339Q408 369 362 289Q370 353 422 389L342 354ZM149 129C76 173 121 275 48 298Q80 295 102 275Q98 342 57 361Q106 360 133 313L110 382 170 339Z"/>
      <path fill="#f3d9d4" d="M367 144C421 211 385 279 483 267Q438 285 412 254Q398 243 385 190ZM113 187Q85 272 48 279Q82 277 99 242Q86 297 46 306Q86 306 106 256Z"/>
      <path fill="#dd3650" d="M370 202Q392 326 460 340Q389 319 370 202M138 256Q98 379 35 360Q88 390 138 256"/>
    </g>
    {/* High folded collar, lacquered clasp and red lining. */}
    <path fill="#171224" stroke="#311126" strokeWidth="4" d="M137 373L110 316 311 293 375 305 358 355Q411 373 436 424Q348 474 261 489L194 460 111 449 65 422Q75 391 137 373Z" />
    <path fill="#971633" d="M114 321L199 339 270 367 366 308 339 367 200 440Z"/>
    <path fill="#ffcbc0" d="M202 294L200 361 226 413 301 343 290 266Z" />
    <path fill="#c66b78" d="M202 294L200 348 220 371 294 312 290 273Z" />
    <path fill="#221228" d="M199 343Q237 364 294 310L296 331Q239 380 200 361Z" />
    <path fill="#32263e" d="M358 306L249 416 221 455 319 398 411 413 369 395 422 412 361 363ZM134 373L81 409 138 402 105 424 196 438Z" />
    <path fill="#ad1234" d="M339 330Q287 371 217 416L236 465 286 404 337 385 304 380ZM135 357L204 396 220 441 179 404 115 396 162 390Z"/>
    <path fill="#f73b49" d="M319 351L219 430 226 414ZM144 373L206 404 209 412Z"/>
    <path fill="none" stroke="#efb067" strokeWidth="2.5" d="M358 318L287 401 273 405 235 459M105 435L161 426 207 447M306 428L365 390 424 417" />
    <path d="M221 357L231 365 225 379 214 368Z" fill="#ffc76d" />
    <path d="M221 362L227 366 224 372 218 367Z" fill="#b41c3f" />
    <g transform="translate(306 425) rotate(24)">
      {[0, 72, 144, 216, 288].map(angle =>
        <path key={angle} transform={`rotate(${angle})`} d="M0-4Q-15-17-4-23L0-19 4-23Q14-16 0-4" fill="#ffa956" />)}
      <circle r="4" fill="#ff4960" />
    </g>

    {/* Face and makeup */}
    <path stroke="#311127" strokeWidth="3" fill="url(#oni-skin)" d="M149 179Q136 223 149 265Q159 295 208 332Q218 340 226 336Q297 306 318 269L342 144 223 110Z" />
    <path fill="#e18283" d="M144 228L151 191 188 165 166 221 202 175 191 212 235 177 206 224 267 167 312 253 297 282 274 314 319 280 351 149 255 118 147 165Z"/>
    <path fill="#f1a08f" d="M150 255L165 276 163 247 195 248 155 237ZM251 233L292 234 306 259 263 249Z"/>
    <path d="M157 191Q175 191 202 209L200 202Q173 186 157 191M229 208Q253 177 288 179Q261 174 243 189L227 202Z" fill="#492039"/>
    <path fill="#ac4859" d="M206 237L198 261 205 265 200 260ZM208 265L215 262 212 265Z"/>
    <path fill="#fff" d="M201 255L205 248 204 257Z"/>
    <OniEye far />
    <OniEye />
    <path fill="#a83547" d="M197 286Q213 279 219 282Q234 278 245 274Q227 292 211 287Z"/>
    <path fill="#fff9dd" d="M214 285L231 281 226 288 224 284Z"/>
    <path fill="#ee7b7f" d="M208 291Q218 294 230 289Q219 299 208 291"/>
    <circle cx="266" cy="271" r="2" fill="#55213b" />
    <path fill="#ff4048" d="M215 174L220 188 214 200 210 187Z"/>
    <path fill="#ffcdba" stroke="#62233e" strokeWidth="3" d="M315 223Q345 195 372 196L346 239Q328 266 310 264Z" />
    <path fill="#a33b51" d="M321 237Q334 211 359 204Q342 220 344 227Q331 224 333 245L320 253Z"/>

    {/* Framing locks, fringe and reflected rim light */}
    <path fill="url(#oni-silver)" stroke="#39203b" strokeWidth="3" d="M143 244Q120 308 146 360Q111 325 112 239Q98 264 75 274C139 188 73 118 191 77Q270 45 337 93Q386 129 387 211L368 185Q368 203 381 217Q351 215 337 199L319 225 259 150Q229 187 197 206L225 155Q194 185 155 193L174 161Q145 187 143 244Z" />
    <path fill="#a197b5" d="M144 132Q102 196 124 281L136 215 170 165 145 179ZM172 176L199 164 180 179 214 164 225 142ZM231 169L216 191 259 150 280 181 304 164 328 215 353 172 372 203 347 134 303 101Z"/>
    <path fill="#fffef0" d="M123 157Q170 82 247 84Q186 75 136 132L144 130ZM191 112L166 145 181 139 172 154 200 136 214 115 217 135 233 115 237 128 255 101 216 108 208 103ZM285 93Q335 104 368 165Q355 122 329 108L334 105Z"/>
    <path fill="#716587" d="M170 100Q120 149 122 198Q116 142 170 100M199 96Q158 133 147 172Q173 113 199 96M258 83Q317 93 335 156Q305 99 258 83"/>
    <g className="oni-fringe">
      <path fill="url(#oni-silver)" d="M263 99C269 164 226 171 207 241Q206 197 232 165Q206 185 175 187Q239 153 240 109Z" />
      <path fill="#8a7996" d="M256 138Q246 166 229 175Q209 207 207 241C226 171 269 164 263 99Z"/>
      <path fill="#fff" d="M231 147L251 107 255 127Z"/>
    </g>
    <g className="oni-sidelock">
      <path fill="url(#oni-silver)" stroke="#39192e" strokeWidth="2" d="M269 125C341 150 307 248 354 287Q382 324 418 306Q405 332 368 326Q410 372 485 356Q414 414 349 359Q308 330 308 245Q304 174 269 125Z"/>
      <path fill="#9d8eae" d="M305 186Q319 278 346 302L338 238Q347 315 413 309Q380 332 352 315Q370 369 444 371Q361 393 333 298Q319 290 314 257L318 287Z" />
      <path fill="#fffcea" d="M330 211Q330 270 373 307Q348 296 340 270L339 283Z"/>
      <path fill="#fd6372" d="M363 343Q410 382 478 358Q406 401 363 343Z" />
    </g>
    <path fill="#ebdde6" d="M178 138Q120 237 173 313Q201 364 162 391Q185 359 161 325Q109 247 145 178Z"/>
    <path fill="#876d8e" d="M144 203Q133 266 171 313Q204 367 156 397Q201 378 189 334Q138 249 144 203Z"/>
    <path fill="#fff9ee" d="M154 163Q106 264 163 322Q120 257 154 163M268 141Q330 203 284 300Q325 253 304 183Z"/>
    <path fill="#7e6a8a" d="M301 188Q333 268 282 304Q326 260 301 188"/>
    <g className="oni-tassel">
      <path fill="none" stroke="#f8b157" strokeWidth="3" d="M339 249L346 292 339 306 330 292 339 249V319" />
      <circle cx="339" cy="248" r="7" stroke="#ffca65" strokeWidth="3" fill="#a81025" />
      <path fill="#e6273a" d="M335 314L344 314 356 385 345 368 341 402 337 374 329 395Z"/>
      <path fill="#ffb059" d="M334 313H345V323H334ZM340 328L345 368 339 350Z" />
    </g>
    {/* Lacquered horns and gold fittings */}
    <path fill="url(#oni-horn)" stroke="#2d0b1c" strokeWidth="3" d="M151 159Q92 115 104 28Q123 78 185 117Q185 141 151 159ZM272 107Q347 73 368 10Q370 109 316 147Q280 144 272 107Z" />
    <path fill="#ff6c5a" d="M107 48Q134 95 178 118L168 121Q130 100 107 48M282 107Q341 81 362 37Q340 100 290 116Z"/>
    <path fill="#250d20" d="M115 82Q132 123 161 132L146 140Q126 125 115 82M305 127Q340 106 357 72Q341 124 314 140Z"/>
    <path fill="none" stroke="#f5ba66" strokeWidth="5" d="M136 143L169 108M277 106L316 145M292 96L326 132" />
    <path fill="none" stroke="#fff4b1" strokeWidth="2" d="M142 136L158 119M277 105L299 127M292 95L306 110" />
  </>;
}

export default function OniScene() {
  return <>
    <svg className="oni-shrine" viewBox="0 0 600 400">
      <path fill="#621126" d="M0 64L79 104 95 102 129 131 166 143 242 197 273 185 322 207 368 261 422 282 600 400H0Z" />
      <path fill="#400d1f" d="M0 103L108 169 143 173 190 210 244 239 274 225 379 301 600 400H0Z" />
      <g transform="rotate(-7 132 147)" fill="#170c19">
        <path d="M17 35Q138 62 266 35L255 58Q142 77 29 59ZM39 64H241V75H39ZM33 94H248V105H33Z" />
        <path d="M69 62H85L82 240H54ZM190 62H206L220 265H195ZM133 74H148V95H133Z"/>
        <path fill="none" stroke="#170c19" strokeWidth="4" d="M74 111Q135 160 197 111" />
        <path d="M92 124L99 126 95 137 101 140 94 156 96 142 89 139ZM128 133H135L130 147 137 146 132 163 131 151 126 153ZM166 128L174 125 172 138 178 138 173 152 173 142 168 143Z" />
        <path fill="none" stroke="#ff6f54" strokeWidth="3" d="M17 35Q138 62 266 35M84 105V217M206 105L213 204"/>
      </g>
      <path fill="#160b17" d="M0 163L35 193 122 210 172 203 201 213 233 215 240 235 297 271 318 278 408 352 600 400H0Z"/>
    </svg>
    <svg className="theme-print oni-art" viewBox="0 0 500 500" strokeLinejoin="round">
      <defs>
        <linearGradient id="oni-moon" x2="0" y2="1">
          <stop stopColor="#ff7351"/><stop offset=".48" stopColor="#eb1737"/><stop offset="1" stopColor="#650e2e"/>
        </linearGradient>
        <linearGradient id="oni-horn" x2=".28" y2="1">
          <stop stopColor="#ffe17f"/><stop offset=".42" stopColor="#ff2f25"/><stop offset="1" stopColor="#6b0224"/>
        </linearGradient>
        <linearGradient id="oni-skin" x2=".6" y2="1">
          <stop stopColor="#ee917e"/><stop offset=".67" stopColor="#ffe4cf"/><stop offset="1" stopColor="#ffb59d"/>
        </linearGradient>
        <linearGradient id="oni-silver" x2=".34" y2="1">
          <stop stopColor="#ffa48b"/><stop offset=".28" stopColor="#ffefeb"/><stop offset=".62" stopColor="#dbd4e5"/><stop offset="1" stopColor="#947fa2"/>
        </linearGradient>
        <linearGradient id="oni-shadow" x2="1" y2=".3">
          <stop stopColor="#e9bbcb"/><stop offset=".56" stopColor="#69547c"/><stop offset="1" stopColor="#fa9397"/>
        </linearGradient>
        <linearGradient id="oni-iris" x2="0" y2="1">
          <stop stopColor="#240419"/><stop offset=".62" stopColor="#ff1d31"/><stop offset="1" stopColor="#ffb330"/>
        </linearGradient>
        <clipPath id="oni-sclera"><path d="M0 5Q19-19 64-14Q48 22 0 5" /></clipPath>
      </defs>
      <circle fill="url(#oni-moon)" cx="245" cy="242" r="202"/>
      <circle className="oni-orbit" fill="none" stroke="#ffc476" strokeWidth="2" strokeDasharray="1 9 44 31 2 9 3 12" cx="245" cy="242" r="214" />
      <path className="oni-wisp" fill="#5b0d27" d="M5 234L142 220 102 235 174 234 10 253 53 239ZM315 140L475 129 418 143 498 141 374 155Z"/>
      <OniPortrait />
    </svg>
  </>;
}
