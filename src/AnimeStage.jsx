import { memo, useEffect, useRef } from 'react';
import { playDance } from './anime-dance.js';
import movie from './anime-stage.mp4';
import poster from './anime-stage.webp';
import './anime-stage.css';

// Silent render of the CC0 VRoid Project sample models Darkness, Vita and
// Victoria Rubin with retargeted Mesh2Motion clips dance-reach-hip,
// dance-arm-pump, dance-charleston and dance-simple (also CC0).
// https://vroid.pixiv.help/hc/en-us/articles/4402614652569
// https://handy.moe/3d/
// https://github.com/Mesh2Motion/mesh2motion-app#license
// https://github.com/Mesh2Motion/mesh2motion-app/tree/main/static/assets/human/animations
// https://creativecommons.org/publicdomain/zero/1.0/
export default memo(function AnimeStage({ paused, footer }) {
  const stage = useRef(null);
  const player = useRef(null);

  useEffect(() => {
    const dock = footer?.current;
    if (!dock) return;
    const element = stage.current;
    const measure = () => { element.style.bottom = dock.offsetHeight + 20 + 'px'; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [footer]);

  useEffect(() => {
    const video = player.current;
    return () => {
      if (video.src) {
        URL.revokeObjectURL(video.src);
        video.removeAttribute('src');
      }
    };
  }, []);

  useEffect(() => {
    if (!paused) return playDance(player.current, movie);
  }, [paused]);

  return (
    <div ref={stage} className="anime-stage">
      <video ref={player} poster={poster} loop muted playsInline disablePictureInPicture tabIndex={-1} />
    </div>
  );
});
