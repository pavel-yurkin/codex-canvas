import test from 'node:test'
import assert from 'node:assert/strict'
import { dancePose } from '../src/anime-dance.js'

const cos = angle => Math.cos(angle * Math.PI / 180)
const sin = angle => Math.sin(angle * Math.PI / 180)

test('Each dancer keeps a foot planted between jumps throughout the loop', () => {
  for (const variant of ['aqua', 'pink', 'gold']) {
    let jumps = 0
    for (let frame = 0; frame < 384; frame++) {
      const { sway, bounce, jump, sides } = dancePose(frame / 30, variant)
      const feet = sides.map(({ thigh, knee }, index) => {
        const side = index ? 1 : -1
        const x = sway + side * (20 - 100 * (sin(thigh) + sin(thigh + knee)))
        const y = 188 + bounce + 100 * (cos(thigh) + cos(thigh + knee))
        assert.ok(y <= 375.001)
        return Math.abs(x - side * 56) < .001 && Math.abs(y - 375) < .001
      })
      if (jump > .01) {
        jumps++
        assert.ok(feet.every(planted => !planted))
      } else {
        assert.ok(feet.some(Boolean))
      }
    }
    assert.ok(jumps > 0)
  }
})

test('All three routines loop smoothly after 32 beats', () => {
  for (const variant of ['aqua', 'pink', 'gold']) {
    const start = dancePose(0, variant)
    const end = dancePose(12.8 - .000001, variant)
    for (const key of ['sway', 'lean', 'bounce', 'nod', 'flare']) {
      assert.ok(Math.abs(start[key] - end[key]) < .001)
    }
    start.sides.forEach((side, i) => {
      for (const key of ['shoulder', 'elbow', 'wrist', 'thigh', 'knee', 'ankle', 'lock']) {
        assert.ok(Math.abs(side[key] - end.sides[i][key]) < .01)
      }
    })
  }
})
