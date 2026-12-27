// A manual pause keeps the current frame and URL until the stage unmounts.
export function playDance(video, movie) {
  const page = video.ownerDocument;
  const controller = new AbortController();
  const { signal } = controller;
  let loading = false;

  async function sync() {
    if (page.hidden) return video.pause();
    if (loading) return;
    try {
      if (!video.src) {
        loading = true;
        // The local server sends whole files. Using a typed blob allows
        // WebKit to seek and loop without requesting HTTP byte ranges.
        const response = await fetch(movie, { signal });
        if (!response.ok) return;
        const clip = await response.blob();
        if (signal.aborted) return;
        video.src = URL.createObjectURL(clip.slice(0, clip.size, 'video/mp4'));
      }
      if (!page.hidden) await video.play();
    } catch {
      // Aborted loads and blocked playback leave the still frame visible.
    } finally {
      loading = false;
    }
  }

  page.addEventListener('visibilitychange', sync, { signal });
  sync();
  return () => {
    controller.abort();
    video.pause();
  };
}
