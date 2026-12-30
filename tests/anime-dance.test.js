import test from 'node:test'
import assert from 'node:assert/strict'
import { playDance, releaseDance } from '../src/anime-dance.js'

const movie = '/assets/stage.mp4'

function stage(t) {
  const page = new EventTarget()
  const video = {
    ownerDocument: page,
    src: '',
    poster: 'still.webp',
    currentTime: 0,
    paused: true,
    async play() { this.paused = false },
    pause() { this.paused = true },
    removeAttribute(key) { this[key] = '' },
    load() { this.currentTime = 0 },
  }
  t.mock.method(video, 'load')
  function hide(hidden) {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return { video, hide }
}

test('The native movie URL is attached only when visible and retained across pauses', t => {
  const { video, hide } = stage(t)
  hide(true)
  const pause = playDance(video, movie)
  assert.equal(video.src, '')
  assert.ok(video.paused)
  hide(false)
  assert.equal(video.src, movie)
  assert.equal(video.paused, false)
  video.currentTime = 3
  hide(true)
  assert.ok(video.paused)
  hide(false)
  assert.equal(video.paused, false)
  pause()
  hide(true)
  hide(false)
  assert.ok(video.paused)
  const stop = playDance(video, movie)
  assert.equal(video.paused, false)
  assert.equal(video.src, movie)
  assert.equal(video.currentTime, 3)
  assert.equal(video.load.mock.callCount(), 0)
  stop()
})

test('Pausing with a pending play request handles the native cancellation', async t => {
  const { video } = stage(t)
  const { promise, reject } = Promise.withResolvers()
  video.play = () => promise
  const pause = playDance(video, movie)
  pause()
  reject(new DOMException('Playback interrupted', 'AbortError'))
  await Promise.resolve()
  assert.equal(video.src, movie)
  assert.ok(video.paused)
})

test('Blocked autoplay leaves the poster available and visibility changes can retry', async t => {
  const { video, hide } = stage(t)
  t.mock.method(video, 'play', async () => { throw new DOMException('Blocked', 'NotAllowedError') }, { times: 1 })
  const stop = playDance(video, movie)
  await Promise.resolve()
  assert.ok(video.paused)
  assert.equal(video.poster, 'still.webp')
  hide(true)
  hide(false)
  assert.equal(video.paused, false)
  stop()
})

test('An unavailable clip or unmount releases the native resource once and preserves the poster', t => {
  const { video } = stage(t)
  releaseDance(video)
  assert.equal(video.load.mock.callCount(), 0)
  const stop = playDance(video, movie)
  releaseDance(video)
  stop()
  releaseDance(video)
  assert.equal(video.src, '')
  assert.equal(video.poster, 'still.webp')
  assert.equal(video.load.mock.callCount(), 1)
})
