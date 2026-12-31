import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";

const MAX_URL = 4096;
const MAX_REDIRECTS = 4;
const FETCH_TIMEOUT = 6000;
const MAX_ACTIVE_REQUESTS = 24;
const METADATA_TTL = 5 * 60 * 1000;
const MAX_CACHED_PREVIEWS = 128;
const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const metadataCache = new Map();
const metadataRequests = new Map();
let activeRequests = 0;
let activeLookups = 0;

// Non-public and special-use ranges, including IPv4 transition addresses.
const blocked = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
]) blocked.addSubnet(prefix, bits);
const ipv6Global = new BlockList();
ipv6Global.addSubnet("2000::", 3, "ipv6");
for (const [prefix, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3ffe::", 16], ["3fff::", 20],
]) blocked.addSubnet(prefix, bits, "ipv6");

class PreviewError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function parsePublicUrl(input, base) {
  const value = typeof input === "string" ? input.trim() : "";
  if (!value || value.length > MAX_URL || /[\u0000-\u001f\u007f\\]/.test(value)) {
    throw new PreviewError(400, "Invalid link URL.");
  }
  let url;
  try {
    url = new URL(value, base);
  } catch {
    throw new PreviewError(400, "Invalid link URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) {
    throw new PreviewError(400, "Link must be a public HTTP or HTTPS URL on its default port.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(hostname);
  const dnsName = hostname.replace(/\.$/, "");
  const internalName = !dnsName.includes(".") ||
    /\.(?:localhost|local|localdomain|internal|intranet|lan|home|corp|test|invalid|example|onion|alt|arpa)$/i.test(dnsName);
  if (family ? !isPublicAddress(hostname, family) : internalName) {
    throw new PreviewError(400, "Link host must be public.");
  }
  url.hash = "";
  if (url.href.length > MAX_URL) throw new PreviewError(400, "Invalid link URL.");
  return url;
}

function isPublicAddress(address, family) {
  if (address.includes("%") || isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address);
  return ipv6Global.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

function resolveAddresses(hostname, signal) {
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    if (activeLookups >= MAX_ACTIVE_REQUESTS) throw new PreviewError(503, "Too many link hosts are resolving.");
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    // Resolve the exact name without a local DNS search suffix.
    const name = hostname.endsWith(".") ? hostname : `${hostname}.`;
    activeLookups++;
    dns.lookup(name, { all: true }, (error, records) => {
      activeLookups--;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(records);
    });
  });
}

async function requestPublic(url, accept, signal) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const records = await resolveAddresses(hostname, signal);
  const ownAddresses = new BlockList();
  for (const entries of Object.values(networkInterfaces())) {
    for (const { address } of entries ?? []) {
      const bareAddress = address.split("%", 1)[0];
      ownAddresses.addAddress(bareAddress, isIP(bareAddress) === 6 ? "ipv6" : "ipv4");
    }
  }
  if (!records?.length || records.some(({ address, family }) => !isPublicAddress(address, family) ||
      ownAddresses.check(address, family === 6 ? "ipv6" : "ipv4"))) {
    throw new PreviewError(400, "Link host must resolve only to public addresses.");
  }
  const pinned = records.find(({ family }) => family === 4) ?? records[0];
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    // Use this IP for the socket and retain Host and TLS verification of the original hostname.
    const request = client.request(url, {
      agent: false,
      family: pinned.family,
      lookup(_hostname, options, callback) {
        if (options.all) callback(null, [pinned]);
        else callback(null, pinned.address, pinned.family);
      },
      signal,
      rejectUnauthorized: true,
      maxHeaderSize: 16 * 1024,
      headers: {
        Accept: accept,
        "Accept-Encoding": "identity",
        "User-Agent": "Orbiwise-LinkPreview/2.0",
      },
    }, resolve);
    request.once("error", reject);
    request.end();
  });
}

async function fetchResource(initialUrl, types, maxBytes, allowPartial = false) {
  if (activeRequests >= MAX_ACTIVE_REQUESTS) throw new PreviewError(503, "Too many link previews are loading.");
  activeRequests++;
  const signal = AbortSignal.timeout(FETCH_TIMEOUT);
  try {
    let url = initialUrl;
    for (let redirects = 0; ; redirects++) {
      const response = await requestPublic(url, types.join(", "), signal);
      try {
        if (REDIRECTS.has(response.statusCode)) {
          if (redirects >= MAX_REDIRECTS || !response.headers.location) {
            throw new PreviewError(502, "Link redirected too many times or has no destination.");
          }
          url = parsePublicUrl(response.headers.location, url);
          continue;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw new PreviewError(502, "Link server returned an error.");
        }
        const contentType = response.headers["content-type"] ?? "";
        const type = contentType.split(";", 1)[0].trim().toLowerCase();
        const encoding = response.headers["content-encoding"]?.trim().toLowerCase();
        if (!types.includes(type) || (encoding && encoding !== "identity")) {
          throw new PreviewError(415, "Link returned an unsupported content type or encoding.");
        }
        if (!allowPartial && Number(response.headers["content-length"]) > maxBytes) {
          throw new PreviewError(413, "Link image is too large.");
        }
        let length = 0;
        const chunks = [];
        for await (const chunk of response) {
          if (!allowPartial && length + chunk.length > maxBytes) {
            throw new PreviewError(413, "Link image is too large.");
          }
          const part = chunk.subarray(0, maxBytes - length);
          chunks.push(part);
          length += part.length;
          if (allowPartial && length === maxBytes) break;
        }
        return { url, bytes: Buffer.concat(chunks, length), type, contentType };
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    if (signal.aborted) throw new PreviewError(504, "Link server timed out.");
    if (error instanceof PreviewError) throw error;
    throw new PreviewError(502, "Link server could not be reached.");
  } finally {
    activeRequests--;
  }
}

const namedEntities = new Map(Object.entries({
  amp: "&", apos: "'", copy: "©", gt: ">", hellip: "…", laquo: "«", ldquo: "“",
  lsquo: "‘", lt: "<", mdash: "—", nbsp: " ", ndash: "–", quot: '"', raquo: "»",
  rdquo: "”", reg: "®", rsquo: "’", trade: "™",
}));

function decodeEntities(value) {
  return value.replace(/&(#(?:x[\da-f]+|\d+)|[a-z][a-z\d]*);/gi, (entity, name) => {
    if (name[0] !== "#") return namedEntities.get(name.toLowerCase()) ?? entity;
    const hex = name[1].toLowerCase() === "x";
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : "\ufffd";
  });
}

function plainText(value, limit) {
  return decodeEntities(value ?? "").replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim().slice(0, limit);
}

function decodeHtml(bytes, contentType) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.toString("utf8").slice(1);
  const charset = contentType.match(/;\s*charset\s*=\s*["']?([\w-]+)/i)?.[1] ??
    bytes.subarray(0, 2048).toString("latin1").match(/<meta\b[^>]*\bcharset\s*=\s*["']?([\w-]+)/i)?.[1];
  if (charset) {
    try { return new TextDecoder(charset).decode(bytes); } catch { /* Use UTF-8 for an unknown charset. */ }
  }
  return bytes.toString("utf8");
}

function metadataFrom(html, url) {
  const metadata = new Map();
  let htmlTitle = "";
  const tags = /<(?:!--|(\/?)([a-z][\w:-]{0,63})(?=[\s/>]))/gi;
  for (let tag; (tag = tags.exec(html));) {
    if (!tag[2]) {
      const end = html.indexOf("-->", tags.lastIndex);
      if (end < 0) break;
      tags.lastIndex = end + 3;
      continue;
    }
    const attributeStart = tags.lastIndex;
    let tagEnd = attributeStart;
    let quote = "";
    for (; tagEnd < html.length; tagEnd++) {
      const char = html[tagEnd];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === ">") break;
      else if (char === '"' || char === "'") quote = char;
    }
    if (tagEnd === html.length) break;
    tags.lastIndex = tagEnd + 1;
    const name = tag[2].toLowerCase();
    if ((name === "head" && tag[1]) || (name === "body" && !tag[1])) break;
    if (tag[1]) continue;
    if (["script", "style", "title", "textarea", "noscript", "template"].includes(name)) {
      const closingTag = new RegExp(`</${name}\\s*>`, "gi");
      closingTag.lastIndex = tags.lastIndex;
      const closing = closingTag.exec(html);
      if (!closing) break;
      if (name === "title" && !htmlTitle) htmlTitle = html.slice(tags.lastIndex, closing.index);
      tags.lastIndex = closingTag.lastIndex;
    } else if (name === "meta") {
      const attributes = new Map();
      const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      for (const [, key, double, single, bare] of html.slice(attributeStart, tagEnd).matchAll(pattern)) {
        if (!attributes.has(key.toLowerCase())) attributes.set(key.toLowerCase(), double ?? single ?? bare ?? "");
      }
      const key = (attributes.get("property") || attributes.get("name"))?.trim().toLowerCase();
      const content = attributes.get("content")?.trim();
      if (key && content && !metadata.has(key)) metadata.set(key, content);
    }
  }
  let image = null;
  for (const key of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image"]) {
    const candidate = metadata.get(key);
    if (!candidate) continue;
    try {
      image = parsePublicUrl(decodeEntities(candidate), url).href;
      break;
    } catch (error) {
      if (!(error instanceof PreviewError)) throw error;
    }
  }
  return {
    title: plainText(metadata.get("og:title"), 300) || plainText(htmlTitle, 300) || url.hostname,
    description: plainText(metadata.get("og:description"), 500) || plainText(metadata.get("description"), 500),
    image,
  };
}

function matchesImageSignature(bytes, type) {
  const ascii = (start, end) => bytes.toString("latin1", start, end);
  switch (type) {
    case "image/png":
      return bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) && ascii(12, 16) === "IHDR";
    case "image/jpeg":
      return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/gif":
      return bytes.length >= 13 && ["GIF87a", "GIF89a"].includes(ascii(0, 6));
    case "image/webp":
      return bytes.length >= 20 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" &&
        ["VP8 ", "VP8L", "VP8X"].includes(ascii(12, 16));
    case "image/avif": {
      if (bytes.length < 16 || ascii(4, 8) !== "ftyp") return false;
      const end = bytes.readUInt32BE();
      if (end < 16 || end > bytes.length) return false;
      if (["avif", "avis"].includes(ascii(8, 12))) return true;
      for (let start = 16; start + 4 <= end; start += 4) {
        if (["avif", "avis"].includes(ascii(start, start + 4))) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

export async function linkPreview(input) {
  const initialUrl = parsePublicUrl(input);
  const key = initialUrl.href;
  const cached = metadataCache.get(key);
  if (cached?.expires > Date.now()) return cached.preview;
  metadataCache.delete(key);
  if (metadataRequests.has(key)) return metadataRequests.get(key);
  const request = fetchResource(initialUrl, HTML_TYPES, 512 * 1024, true).then(({ url, bytes, contentType }) => {
    const preview = metadataFrom(decodeHtml(bytes, contentType), url);
    if (metadataCache.size >= MAX_CACHED_PREVIEWS) metadataCache.delete(metadataCache.keys().next().value);
    metadataCache.set(key, { preview, expires: Date.now() + METADATA_TTL });
    return preview;
  });
  metadataRequests.set(key, request);
  try {
    return await request;
  } finally {
    metadataRequests.delete(key);
  }
}

export async function linkPreviewImage(input) {
  const { bytes, type } = await fetchResource(parsePublicUrl(input), IMAGE_TYPES, 5 * 1024 * 1024);
  if (!matchesImageSignature(bytes, type)) throw new PreviewError(415, "Link image does not match its content type.");
  return { bytes, type };
}
