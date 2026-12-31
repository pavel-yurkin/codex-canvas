export const webLinkSize = { width: 320, height: 178 };
export const maxWebLinkLength = 2048;

export function webLink(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length > maxWebLinkLength || !/^https?:\/\//iu.test(text) || /[\s\u0000-\u001f\u007f\\]/u.test(text)) return null;
  try {
    const url = new URL(text);
    return url.username || url.password || url.href.length > maxWebLinkLength ? null : url.href;
  } catch {
    return null;
  }
}
