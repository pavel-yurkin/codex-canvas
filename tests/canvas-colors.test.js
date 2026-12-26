import assert from 'node:assert/strict'
import test from 'node:test'
import { canvasColors, canvasStroke, canvasTint, isCanvasColor } from '../src/canvas-colors.js'

test('Canvas presets retain the sticky note palette and custom colors round-trip unchanged', () => {
  assert.deepEqual(canvasColors.map(({ value }) => value), ['1', '2', '3', '4', '5', '6'])
  for (const { value, hex } of canvasColors) {
    assert.equal(canvasTint(value), hex)
    assert.equal(canvasStroke(value), hex)
  }
  for (const value of ['#000000', '#FfDDaa', '#123456']) {
    assert.equal(isCanvasColor(value), true)
    assert.equal(canvasTint(value), value)
  }
  for (const value of [null, undefined, true, 'red', 2, '#fff', '#88ff88aa', 'var(--accent)']) {
    assert.equal(canvasTint(value), undefined)
    assert.equal(canvasStroke(value), undefined)
  }
})

test('Thin strokes stay visible on dark themes without lightening bright colors', () => {
  assert.equal(canvasStroke('#000000'), '#6e6e6e')
  assert.equal(canvasStroke('#ffffff'), '#ffffff')
  assert.equal(canvasStroke('#00ff88'), '#00ff88')
  assert.match(canvasStroke('#0000ff'), /^#[a-f0-9]{4}ff$/)
})
