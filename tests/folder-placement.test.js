import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dimensions, placeAtRoot, placeInFrame } from '../src/board.js'

test('folders inserted from the sidebar go below visible root cards, including at negative coordinates', () => {
  const hidden = { hidden: true, x: -800, y: 440, height: 100 }
  const nested = { parentId: 'p', x: -900, y: 840, height: 100 }
  assert.deepEqual(placeAtRoot([hidden, nested]), { x: 120, y: 120 })
  const frame = { id: 'p', parentId: null, x: -440, y: -700, height: 400 }
  const card = { parentId: null, x: 100, y: -280, height: 180 }
  assert.deepEqual(placeAtRoot([frame, card, nested, hidden]), { x: -440, y: -78 })
})

test('repeated creation within a folder places subfolders below the header and clear of siblings', () => {
  const frame = { id: 'p', ...dimensions('frame') }
  const first = { parentId: frame.id, ...placeInFrame('frame', frame, []), ...dimensions('frame', frame) }
  assert.ok(first.y >= 48)
  const next = placeInFrame('frame', frame, [first])
  assert.ok(next.y > first.y + first.height)
})
