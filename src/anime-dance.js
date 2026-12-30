// Reset native loading on unmount or a media error, leaving the poster intact.
export function releaseDance(video) {
  if (!video.src) return;
  video.removeAttribute('src');
  video.load();
}

export function playDance(video, movie) {
  const page = video.ownerDocument;

  function sync() {
    if (page.hidden) return video.pause();
    // Only attach the URL on first play. Pauses preserve the current frame.
    if (!video.src) video.src = movie;
    video.play().catch(() => {
      // Autoplay may be blocked or a pause may interrupt pending playback.
    });
  }

  page.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    page.removeEventListener('visibilitychange', sync);
    video.pause();
  };
}
