import cherry from './cherry.webp';
import sapphire from './sapphire.webp';
import './club-scene.css';

// Coordinates use the native 887 × 1774 artwork. Highlights stay on the
// jewelry, microphone and hair when the canvas changes size.
const wings = [
  {
    image: cherry,
    side: 'left',
    glints: [[103, 215], [578, 443], [204, 787], [518, 853], [383, 797], [572, 1124], [357, 1037], [58, 1124]],
    highlights: [
      'M4 144Q73 8 189 2',
      'M404 353C485 298 508 172 610 136',
      'M0 749C99 741 85 579 185 507',
      'M414 972Q468 698 624 761',
    ],
  },
  {
    image: sapphire,
    side: 'right',
    glints: [[751, 350], [402, 239], [582, 350], [398, 831], [728, 1065], [211, 879], [692, 1285], [543, 1276]],
    highlights: [
      'M27 380C21 329 156 315 135 207',
      'M608 130C545 36 764 65 837 190',
      'M44 862Q60 672 242 572',
      'M517 824C512 663 723 796 856 912',
    ],
  },
];

export default function ClubScene() {
  return (
    <div className="club-stage">
      {wings.map(({ image, side, glints, highlights }, wing) => (
        <div key={side} className={'club-wing club-' + side}>
          <img className="club-portrait" src={image} alt="" draggable="false" />
          <svg className="club-lights" viewBox="0 0 887 1774">
            {highlights.map((d, i) => (
              <path className="club-highlight" d={d} pathLength="1" key={d}
                style={{ animationDelay: -1.5 * (i + wing / 2) + 's' }} />
            ))}
            {glints.map(([x, y], i) => (
              <g key={x} transform={`translate(${x} ${y})`}>
                <path className="club-glint" style={{ animationDelay: -.75 * (i + wing / 2) + 's' }}
                  d="M0-46Q2-3 32 0Q2 3 0 46Q-2 3-32 0Q-2-3 0-46Z" />
              </g>
            ))}
          </svg>
          <div className="club-spotlight" />
        </div>
      ))}
    </div>
  );
}
