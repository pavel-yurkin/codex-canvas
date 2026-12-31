import titans from './titans.webp';
import './titans-scene.css';

// Paint the light in the same coordinate system as the armor so the visor
// and rim highlights stay aligned even when a narrow pane crops the scene.
export default function TitansScene() {
  return (
    <div className="titans-stage">
      <div className="titans-panorama">
        <img className="titans-art" src={titans} alt="" draggable="false" />
        <svg className="titans-light" viewBox="0 0 1672 941">
          <g color="#ed68ff">
            <path className="titans-visor" d="M398 259 445 284 472 322 438 307Z" />
            <path className="titans-flare" d="M212 289 439 288 644 301 438 297Z" />
            <path className="titans-rim" pathLength="1" d="M667 0 648 69 624 155 575 282 533 359 489 345" />
            <path className="titans-rim" pathLength="1" d="M0 300C150 382 259 528 301 560L431 643 504 747" />
          </g>
          <g color="#27ecff">
            <path className="titans-visor" d="M1247 427 1282 388 1388 346 1366 361 1338 392 1280 409 1245 439Z" />
            <path className="titans-flare" d="M1034 403 1313 380 1559 377 1313 390Z" />
            <path className="titans-rim" pathLength="1" d="M1454 12 1354 92 1325 154 1267 305 1162 378" />
            <path className="titans-rim" pathLength="1" d="M1672 433 1512 507 1361 599 1276 741" />
          </g>
        </svg>
        {Array.from({ length: 20 }, (_, i) => (
          <i key={i} className="titans-spark" style={{
            left: (i * 37 % 97) + '%',
            top: 62 + i * 19 % 37 + '%',
            animationDelay: -.3 * i + 's',
          }} />
        ))}
      </div>
    </div>
  );
}
