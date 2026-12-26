import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appearanceKey, themes, readAppearance, saveAppearance } from '../src/appearance.js'

function storage(t, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
}

test('the theme and animation pause round-trip without saving any board state', t => {
  const values = new Map()
  storage(t, { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
  assert.equal(readAppearance().theme.id, 'taiga')
  for (const theme of themes) {
    for (const paused of [true, false]) {
      saveAppearance({ theme, paused })
      assert.deepEqual(readAppearance(), { theme, paused })
    }
  }
  assert.deepEqual([...values.keys()], [appearanceKey])
})

test('a removed theme falls back to Taiga and keeps the motion preference', t => {
  storage(t, { getItem: () => JSON.stringify({ theme: 'retired', paused: true }) })
  assert.deepEqual(readAppearance(), { theme: themes[0], paused: true })
})

test('unsupported, corrupt or inaccessible preferences safely fall back to the original palette', t => {
  let data
  storage(t, {
    getItem() {
      if (!data) throw new Error('Storage disabled')
      return data
    },
    setItem() { throw new Error('Storage disabled') },
  })
  for (data of [null, '{', '{"theme":"unknown","paused":"false"}']) {
    assert.deepEqual(readAppearance(), { theme: themes[0], paused: false })
  }
  assert.doesNotThrow(() => saveAppearance({ theme: themes[1], paused: true }))
})
