import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import AnimeDancer from './AnimeDancer.jsx';
import { dancePose } from './anime-dance.js';
import './anime-stage.css';

const performers = ['aqua', 'gold', 'pink'];

function setPose(parts, pose) {
  function transform(name, value) {
    parts[name].setAttribute('transform', value);
  }
  const { sway, bounce, jump, lean, nod, sides, flare } = pose;
  transform('pelvis', `translate(${sway} ${bounce})`);
  transform('shadow', `translate(0 408) scale(${1 - jump * .3}) translate(0 -408)`);
  transform('back', `rotate(${lean} 0 188)`);
  transform('torso', `rotate(${lean} 0 188)`);
  transform('hair', `rotate(${nod} 0 50)`);
  transform('head', `rotate(${nod} 0 50)`);
  transform('sash', `rotate(${flare} 32 174)`);
  sides.forEach((side, index) => {
    const suffix = index ? '-right' : '-left';
    for (const joint of ['thigh', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist']) {
      transform(joint + suffix, `rotate(${side[joint]})`);
    }
    transform('lock' + suffix, `rotate(${side.lock} ${index ? 55 : -55} -39)`);
    parts['eye' + suffix].setAttribute('visibility', side.closed ? 'hidden' : 'visible');
    parts['blink' + suffix].setAttribute('visibility', side.closed ? 'visible' : 'hidden');
  });
}

export default memo(function AnimeStage({ paused, footer }) {
  const stage = useRef(null);
  const elapsed = useRef(0);

  // The graph replaces the dock. Wait until its sibling ref is attached,
  // then track the dock as it wraps onto multiple rows.
  useEffect(() => {
    const dock = footer?.current;
    if (!dock) return;
    const element = stage.current;
    const measure = () => { element.style.bottom = dock.offsetHeight + 24 + 'px'; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [footer]);

  // Animate only the joints, outside React's render cycle. Pausing or hiding
  // the window stops the frame loop without losing the beat.
  useLayoutEffect(() => {
    const rigs = performers.map(variant => {
      const nodes = stage.current.querySelectorAll('.dancer-' + variant + ' [data-dance]');
      return Object.fromEntries([...nodes].map(node => [node.dataset.dance, node]));
    });
    let previous;
    let frame;
    function draw() {
      rigs.forEach((rig, i) => setPose(rig, dancePose(elapsed.current, performers[i])));
    }
    function animate(now) {
      previous ??= now;
      if (now - previous >= 1000 / 30 - 1) {
        // Play the original 150 BPM dance at 108 BPM in the background.
        elapsed.current += (now - previous) / 1000 * (108 / 150);
        previous = now;
        draw();
      }
      frame = requestAnimationFrame(animate);
    }
    function sync() {
      cancelAnimationFrame(frame);
      previous = undefined;
      if (!paused && !document.hidden) frame = requestAnimationFrame(animate);
    }
    draw();
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [paused]);

  return (
    <div ref={stage} className="anime-stage">
      <div className="anime-trio">
        {performers.map(variant => <AnimeDancer key={variant} variant={variant} />)}
      </div>
    </div>
  );
});
