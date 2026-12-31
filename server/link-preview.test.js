import assert from "node:assert/strict";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import test from "node:test";
import { linkPreview, linkPreviewImage } from "./link-preview.js";

const publicIPv4 = { address: "93.184.216.34", family: 4 };
const publicIPv6 = { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 };
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
  "base64",
);

function mockWeb(t, respond, addresses = () => [publicIPv6, publicIPv4]) {
  const resolved = [];
  const requested = [];
  t.mock.method(dns, "lookup", (name, options, callback) => {
    assert.deepEqual(options, { all: true });
    resolved.push(name);
    queueMicrotask(() => callback(null, addresses(name)));
  });
  function request(url, options, callback) {
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.headers["Accept-Encoding"], "identity");
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(options.headers.Authorization, undefined);
    options.lookup(url.hostname, { all: true }, (error, records) => {
      assert.equal(error, null);
      assert.deepEqual(records, [publicIPv4]);
    });
    requested.push(url.href);
    const request = new EventEmitter();
    request.end = () => {
      const { status = 200, headers = { "content-type": "text/html" }, body = "" } = respond(url);
      const response = Readable.from([Buffer.from(body)]);
      Object.assign(response, { statusCode: status, headers });
      queueMicrotask(() => callback(response));
    };
    return request;
  }
  t.mock.method(http, "request", request);
  t.mock.method(https, "request", request);
  return { resolved, requested };
}

test("previews read head tags after a verified redirect and reuse the result", async (t) => {
  const { resolved, requested } = mockWeb(t, (url) => url.pathname === "/jump" ? {
    status: 302,
    headers: { location: "https://destination.com/articles/page" },
  } : {
    body: `<html><head><!-- <meta property="og:title" content="Fake"> -->
      <title> fallback </title><script>const text = '<meta property="og:title" content="Hidden">';</script>
      <META content=' A &amp; B ' PROPERTY='OG:TITLE'>
      <meta name="description" content="Text &#x2014; with > and Cyrillic &#1072;">
      <meta property="og:image:secure_url" content="http://192.168.0.5/image.png">
      <meta property="og:image" content="./cover.png?width=20&amp;height=20">
      </head><body><meta property="og:description" content="Not from the head"></body></html>`,
  });
  const url = "http://preview.com/jump";
  const [first, second] = await Promise.all([linkPreview(url), linkPreview(`${url}#heading`)]);
  const expected = {
    title: "A & B",
    description: "Text — with > and Cyrillic а",
    image: "https://destination.com/articles/cover.png?width=20&height=20",
  };
  assert.deepEqual(first, expected);
  assert.deepEqual(second, expected);
  assert.deepEqual(await linkPreview(url), expected);
  assert.deepEqual(requested, ["http://preview.com/jump", "https://destination.com/articles/page"]);
  assert.deepEqual(resolved, ["preview.com.", "destination.com."]);
});

test("an HTML title is used when Open Graph tags are missing", async (t) => {
  mockWeb(t, () => ({
    headers: { "content-type": "text/html; charset=windows-1252" },
    body: Buffer.from("<head><title>Caf\xe9 &raquo; lunch</title></head>", "latin1"),
  }));
  assert.deepEqual(await linkPreview("https://fallback.com/"), {
    title: "Café » lunch",
    description: "",
    image: null,
  });
});

test("previews fall back to Twitter cards and schema.org metadata", async (t) => {
  mockWeb(t, (url) => ({
    body: url.pathname === "/twitter" ? `<head><title>Site headline</title>
      <meta name="twitter:title" content="Article &amp; source">
      <meta name="twitter:description" content="Short description">
      <meta name="twitter:image:src" content="./story.png">
      <meta itemprop="name" content="Schema headline">
      </head>` : `<head><title>Shop</title>
      <meta itemprop="name" content="A desk lamp">
      <meta itemprop="description" content="A detailed product description">
      <link itemprop="image" href="/desk-lamp.jpg">
      </head>`,
  }));
  assert.deepEqual(await linkPreview("https://metadata.com/twitter"), {
    title: "Article & source", description: "Short description", image: "https://metadata.com/story.png",
  });
  assert.deepEqual(await linkPreview("https://metadata.com/product"), {
    title: "A desk lamp", description: "A detailed product description", image: "https://metadata.com/desk-lamp.jpg",
  });
});

test("Google Workspace sign-in redirects do not become document previews", async (t) => {
  const { requested } = mockWeb(t, (url) => {
    assert.equal(url.hostname, "docs.google.com");
    return url.pathname === "/document/d/restricted/edit"
      ? { status: 302, headers: { location: "https://accounts.google.com/ServiceLogin" } }
      : { body: "<head><title>Public document</title></head>" };
  });
  const restricted = "https://docs.google.com/document/d/restricted/edit";
  const shared = "https://docs.google.com/document/d/shared/edit";
  await assert.rejects(linkPreview(restricted), { statusCode: 401 });
  assert.deepEqual(await linkPreview(shared), { title: "Public document", description: "", image: null });
  assert.deepEqual(requested, [restricted, shared]);
});

test("YouTube URL variants share one structured title, author and verified thumbnail", async (t) => {
  const videoId = "abc123XYZ_-";
  const watch = `https://www.youtube.com/watch?v=${videoId}`;
  const thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const { requested } = mockWeb(t, (url) => {
    assert.equal(url.origin + url.pathname, "https://www.youtube.com/oembed");
    assert.equal(url.searchParams.get("url"), watch);
    assert.equal(url.searchParams.get("format"), "json");
    return {
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: JSON.stringify({
        title: " A & B ", author_name: "The channel", thumbnail_url: thumbnail,
        html: '<iframe src="https://www.youtube.com/embed/abc123XYZ_-"></iframe>',
      }),
    };
  });
  const expected = { title: "A & B", description: "The channel", image: thumbnail };
  const results = await Promise.all([
    linkPreview(`https://youtu.be/${videoId}?t=30`),
    linkPreview(`https://www.youtube.com/shorts/${videoId}`),
    linkPreview(watch + "&feature=share"),
  ]);
  assert.deepEqual(results, [expected, expected, expected]);
  assert.deepEqual(await linkPreview(watch), expected);
  assert.equal(requested.length, 1);
});

test("YouTube uses HTML metadata when oEmbed is unavailable and ignores unverified thumbnails", async (t) => {
  const missingId = "ZYX321abc-_";
  const invalidImageId = "nop456QRS_-";
  const missing = `https://www.youtube.com/watch?v=${missingId}`;
  const invalidImage = `https://www.youtube.com/watch?v=${invalidImageId}`;
  const officialImage = `https://i.ytimg.com/vi/${invalidImageId}/hqdefault.jpg`;
  const { requested } = mockWeb(t, (url) => {
    if (url.pathname === "/oembed") {
      if (url.searchParams.get("url") === missing) return { status: 404 };
      assert.equal(url.searchParams.get("url"), invalidImage);
      return {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Structured title", author_name: "The channel",
          thumbnail_url: `https://i.ytimg.com/vi/${missingId}/hqdefault.jpg` }),
      };
    }
    assert.equal(url.pathname, "/watch");
    return { body: url.searchParams.get("v") === missingId
      ? "<head><title>Fallback title</title><meta name='description' content='Fallback description'></head>"
      : `<head><title>HTML title</title><meta property="og:image" content="${officialImage}"></head>` };
  });
  assert.deepEqual(await linkPreview(missing), {
    title: "Fallback title", description: "Fallback description", image: null,
  });
  assert.deepEqual(await linkPreview(invalidImage), {
    title: "Structured title", description: "The channel", image: officialImage,
  });
  assert.deepEqual(requested.filter((href) => new URL(href).pathname === "/watch"), [missing, invalidImage]);
});

test("only public default-port HTTP(S) hosts and DNS answers reach HTTP", async (t) => {
  const { resolved, requested } = mockWeb(t, () => assert.fail("Invalid destinations must never be fetched"), () => [
    publicIPv4,
    { address: "fd00::7", family: 6 },
  ]);
  for (const url of [
    "file:///C:/Windows/win.ini",
    "https://someone:password@preview.com/",
    "https://preview.com:8080/",
    "http://localhost/",
    "http://host.local./",
    "http://127.0.0.1/",
    "http://0x7f000001/",
    "http://[::ffff:127.0.0.1]/",
    "http://[2002:7f00:1::1]/",
    "https://mixed.com/",
  ]) await assert.rejects(linkPreview(url), { statusCode: 400 });
  assert.deepEqual(resolved, ["mixed.com."]);
  assert.deepEqual(requested, []);
});

test("redirect destinations are validated by both the page and image clients", async (t) => {
  const { resolved, requested } = mockWeb(t, () => ({ status: 302, headers: { location: "https://private.com/picture" } }),
    (name) => name === "private.com." ? [{ address: "10.4.0.2", family: 4 }] : [publicIPv4]);
  await assert.rejects(linkPreview("https://redirect-page.com/"), { statusCode: 400 });
  await assert.rejects(linkPreviewImage("https://redirect-image.com/"), { statusCode: 400 });
  assert.deepEqual(resolved, ["redirect-page.com.", "private.com.", "redirect-image.com.", "private.com."]);
  assert.deepEqual(requested, ["https://redirect-page.com/", "https://redirect-image.com/"]);
});

test("the fetch deadline also applies to DNS resolution", async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", (milliseconds) => {
    assert.equal(milliseconds, 6000);
    return deadline.signal;
  });
  let answer;
  t.mock.method(dns, "lookup", (_host, _options, callback) => { answer = callback; });
  t.mock.method(https, "request", () => assert.fail("Late DNS answers must not trigger HTTP"));
  const failed = assert.rejects(linkPreview("https://timeout.com/"), { statusCode: 504 });
  deadline.abort();
  await failed;
  answer(null, [publicIPv4]);
});

test("image proxy accepts raster files whose signature matches their media type", async (t) => {
  mockWeb(t, (url) => {
    const samples = new Map([
      ["/photo.png", ["image/png", png]],
      ["/view/Sunset%20cover", ["image/png", png]],
      ["/mismatch.jpg", ["image/jpeg", png]],
      ["/mislabelled.png", ["image/png", "<html>Not an image</html>"]],
      ["/vector.svg", ["image/svg+xml", "<svg></svg>"]],
      ["/too-large.png", ["image/png", Buffer.alloc(5 * 1024 * 1024 + 1)]],
    ]);
    const [type, body] = samples.get(url.pathname);
    return { headers: { "content-type": type }, body };
  });
  assert.deepEqual(await linkPreviewImage("https://images.com/photo.png"), { type: "image/png", bytes: png });
  for (const path of ["/mismatch.jpg", "/mislabelled.png", "/vector.svg"]) {
    await assert.rejects(linkPreviewImage(`https://images.com${path}`), { statusCode: 415 });
    await assert.rejects(linkPreview(`https://images.com${path}`), { statusCode: 415 });
  }
  await assert.rejects(linkPreviewImage("https://images.com/too-large.png"), { statusCode: 413 });
  await assert.rejects(linkPreview("https://images.com/too-large.png"), { statusCode: 413 });
  const image = "https://images.com/view/Sunset%20cover";
  assert.deepEqual(await linkPreview(image), { title: "Sunset cover", description: "", image });
});
