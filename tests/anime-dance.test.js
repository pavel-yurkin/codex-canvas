import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { playDance } from '../src/anime-dance.js'

function stage(t) {
  const page = new EventTarget()
  const video = {
    ownerDocument: page,
    src: '',
    paused: true,
    play() { this.paused = false },
    pause() { this.paused = true },
  }
  t.after(() => URL.revokeObjectURL(video.src))
  function hide(hidden) {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return { video, hide }
}

test('Dance playback waits for visibility and reuses the same clip after a pause', async t => {
  const { video, hide } = stage(t)
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('clip'))
  hide(true)
  const pause = playDance(video, 'stage.mp4')
  assert.equal(request.mock.callCount(), 0)
  hide(false)
  hide(true)
  hide(false)
  await setImmediate()
  assert.equal(video.paused, false)
  const url = video.src
  assert.match(url, /^blob:/)
  hide(true)
  assert.equal(video.paused, true)
  hide(false)
  assert.equal(video.paused, false)
  pause()
  hide(true)
  hide(false)
  assert.equal(video.paused, true)
  const stop = playDance(video, 'stage.mp4')
  assert.equal(video.paused, false)
  assert.equal(video.src, url)
  assert.equal(request.mock.callCount(), 1)
  stop()
})

test('Pausing during a load prevents late playback and cancels the request', async t => {
  const { video } = stage(t)
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('clip'))
  const pause = playDance(video, 'stage.mp4')
  pause()
  await setImmediate()
  assert.equal(request.mock.calls[0].arguments[1].signal.aborted, true)
  assert.equal(video.src, '')
  assert.equal(video.paused, true)
})

test('An unavailable clip leaves the poster in place', async t => {
  const { video } = stage(t)
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }))
  const stop = playDance(video, 'stage.mp4')
  await setImmediate()
  assert.equal(video.src, '')
  assert.equal(video.paused, true)
  stop()
})
