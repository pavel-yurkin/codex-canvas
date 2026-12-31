export const webLinkSize = { width: 320, height: 178 };
export const maxWebLinkLength = 2048;
export const maxSiteAddressLength = 32768;
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const googleKinds = new Map([
  ['document', 'google-docs'], ['spreadsheets', 'google-sheets'], ['presentation', 'google-slides'],
  ['forms', 'google-forms'], ['drawings', 'google-drawings'],
]);

export function webLink(value) {
  return httpAddress(value, maxWebLinkLength);
}

function httpAddress(value, limit) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length > limit || !/^https?:\/\//iu.test(text) || /[\s\u0000-\u001f\u007f\\]/u.test(text)) return null;
  try {
    const url = new URL(text);
    return url.username || url.password || url.href.length > limit ? null : url.href;
  } catch {
    return null;
  }
}

// Keep link cards' stricter paste rules. Only a browser address field infers HTTPS.
export function siteAddress(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const bare = /^(?:(?:[\p{L}\d-]+\.)+[\p{L}\d-]+|localhost)(?::\d+)?(?:[/?#]|$)/iu.test(text);
  const href = httpAddress(bare ? 'https://' + text : text, maxSiteAddressLength);
  if (!href) return null;
  const { origin, hostname, port } = new URL(href);
  if (origin === globalThis.location?.origin || port === '4322'
    || (port === '5174' && /^(?:127\..*|localhost\.?|\[::1\])$/iu.test(hostname))) return null;
  return href;
}

export function youtubeVideoId(input) {
  const parsed = input instanceof URL ? input : webLink(input);
  if (!parsed) return null;
  const url = parsed instanceof URL ? parsed : new URL(parsed);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.$/u, '');
  const path = url.pathname.split('/').filter(Boolean);
  let id;
  if (host === 'youtu.be' && path.length === 1) id = path[0];
  else if (youtubeHosts.has(host)) {
    if (path.length === 1 && path[0] === 'watch') id = url.searchParams.get('v');
    else if (path.length === 2 && ['shorts', 'live', 'embed'].includes(path[0])) id = path[1];
  } else if (host === 'www.youtube-nocookie.com' && path.length === 2 && path[0] === 'embed') id = path[1];
  return typeof id === 'string' && /^[a-z\d_-]{11}$/iu.test(id) ? id : null;
}

export function webLinkType(url) {
  if (youtubeVideoId(url)) return 'youtube';
  const host = url.hostname.replace(/\.$/u, '');
  if (host === 'docs.google.com') return googleKinds.get(url.pathname.split('/')[1]) ?? 'google-docs';
  if (host === 'drive.google.com') return 'google-drive';
  if (host === 'forms.gle') return 'google-forms';
  if (/\.pdf$/iu.test(url.pathname)) return 'pdf';
  if (/\.(?:png|jpe?g|gif|webp|avif)$/iu.test(url.pathname)) return 'image';
  if (/\.(?:csv|docx?|xlsx?|pptx?|zip|md|txt)$/iu.test(url.pathname)) return 'file';
  return 'web';
}
