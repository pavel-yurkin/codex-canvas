// One 32-count routine at 150 BPM. Angles are measured outwards from vertical,
// in each side's local coordinates, so the two backing dancers can mirror it.
const reach = [135, 157];
const point = [92, 102];
const cheer = [74, 175];
const flex = [42, 166];
const low = [24, 6];
const wing = [63, 23];
const hip = [39, -51];
const heart = [7, -119];
const arms = [
  [reach, hip], [flex, hip], [reach, low], [cheer, flex],
  [hip, reach], [hip, flex], [low, reach], [cheer, cheer],
  [point, point], [wing, wing], [point, cheer], [flex, flex],
  [cheer, point], [low, point], [hip, hip], [low, low],
  [reach, reach], [flex, flex], [reach, reach], [wing, wing],
  [point, hip], [hip, point], [heart, heart], [hip, hip],
  [flex, cheer], [cheer, flex], [flex, cheer], [cheer, flex],
  [reach, point], [point, reach], [low, low], [reach, reach],
];

const radians = Math.PI / 180;
const swing = beats => Math.sin(beats * Math.PI);
const mix = (a, b, weight) => a + (b - a) * weight;

function arm(count, side, mirror) {
  const index = side * mirror < 0 ? 0 : 1;
  const from = arms[Math.floor(count)][index];
  const to = arms[(Math.floor(count) + 1) % arms.length][index];
  const weight = (1 - Math.cos((count % 1) * Math.PI)) / 2;
  const upper = mix(from[0], to[0], weight) + swing(count * 2) * 7;
  const forearm = mix(from[1], to[1], weight) + swing(count * 2 - .25) * 10;
  return { shoulder: -upper, elbow: upper - forearm, wrist: swing(count * 2 + side * .25) * 13 };
}

// Solve both 100-unit leg segments from the planted foot back to the hip.
function leg(count, side, mirror, sway, bounce, jump) {
  const kicking = Math.max(0, -side * mirror * swing(count));
  const step = kicking ** 2;
  const kick = step * (count >= 8 && count < 16 ? 1 : .22);
  const x = 56 + kick * 74 + jump * 18;
  const y = 375 - step * 25 - kick * 34 - jump * 62;
  const dx = x - 20 - side * sway;
  const dy = y - 188 - bounce;
  const axis = -Math.atan2(dx, dy) / radians;
  const bend = Math.acos(Math.min(1, Math.hypot(dx, dy) / 200)) / radians;
  return { thigh: axis - bend, knee: 2 * bend, ankle: kick * -27 + jump * 22 - axis - bend };
}

export function dancePose(seconds, dancer) {
  const lead = dancer === 'pink';
  const mirror = dancer === 'aqua' ? -1 : 1;
  const count = (seconds * 2.5 + (lead ? 0 : .18)) % arms.length;
  const pulse = Math.cos(count * 2 * Math.PI);
  const sway = mirror * 24 * swing(count);
  const jump = count % 8 >= 7 ? swing(count % 1) : 0;
  const bounce = -6 + pulse * 2.5 - jump * 41;
  const lean = mirror * (7 * swing(count - .16) + 4 * swing(count * .5));
  const nod = -lean * .84 + mirror * 8 * swing(count - .48);
  const hair = mirror * 10 * swing(count - .67);
  const blink = (count + (dancer === 'gold' ? 1.5 : 0)) % 6 < .22 && count > 1;
  const wink = count > 5 && count < 5.85 || count > 21.6 && count < 22.7;
  const sides = [-1, 1].map(side => ({
    ...leg(count, side, mirror, sway, bounce, jump),
    ...arm(count, side, mirror),
    lock: (hair + side * (pulse * 4 + jump * 13)) * (dancer === 'gold' ? .28 : 1),
    closed: blink || (wink && side === mirror),
  }));
  return { sway, bounce, jump, lean, nod, sides, flare: -lean * .65 + hair * .25 };
}
