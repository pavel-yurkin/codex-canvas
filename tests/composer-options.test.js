import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeModel, supportsSpeed, turnOptions } from '../src/chat-run-options.js'
import { linkedSources } from '../src/chat-sources.js'

const models = [
  { id: 'one', model: 'first', isDefault: true, supportsFast: true, defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }] },
  { id: 'two', model: 'second', supportsFast: false, defaultReasoningEffort: 'low',
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }] },
]

test('changing the model preserves valid overrides and returns to standard speed for incompatible models', () => {
  const options = { model: 'one', effort: 'high', serviceTier: 'fast', mode: 'plan' }
  const automatic = changeModel(options, '', models)
  assert.deepEqual(turnOptions(automatic, models), { ...options, model: 'first' })
  const next = changeModel(options, 'second', models)
  assert.deepEqual(turnOptions(next, models), { model: 'second', effort: 'low', serviceTier: 'default', mode: 'plan' })
  assert.deepEqual(turnOptions(changeModel(next, '', models), models),
    { model: 'first', effort: 'medium', serviceTier: 'default', mode: 'plan' })
  assert.equal(options.serviceTier, 'fast')
  assert.equal(turnOptions({ model: 'second', effort: 'low' }, null).model, 'second')
})

test('Ultrafast follows model capabilities independently of Ultra reasoning', () => {
  const sol = { ...models[0], id: 'sol', model: 'sol', isDefault: false, supportsUltrafast: true,
    supportedReasoningEfforts: [{ reasoningEffort: 'ultra' }, { reasoningEffort: 'high' }] }
  const catalog = [...models, sol]
  const options = { model: 'sol', effort: 'ultra' }
  assert.equal(turnOptions(options, catalog).serviceTier, 'default')
  assert.equal(supportsSpeed(sol, 'ultrafast'), true)
  assert.equal(supportsSpeed(models[0], 'ultrafast'), false)
  const accelerated = { ...options, effort: 'high', serviceTier: 'ultrafast' }
  assert.deepEqual(turnOptions(changeModel(accelerated, 'sol', catalog), catalog), accelerated)
  assert.deepEqual(turnOptions(changeModel(accelerated, '', catalog), catalog),
    { model: 'first', effort: 'high', serviceTier: 'default' })
  assert.equal(changeModel({ ...accelerated, serviceTier: 'fast' }, 'first', catalog).serviceTier, 'fast')
})

test('the pre-send save and chat context include nested cards once and respect the source limit', () => {
  const nodes = [
    { id: 'chat', kind: 'chat' },
    { id: 'group', kind: 'frame' },
    { id: 'sub', kind: 'frame', parentId: 'group' },
    { id: 'folder', kind: 'frame', imported: true },
    { id: 'hidden', parentId: 'folder', kind: 'markdown' },
    { id: 'other', kind: 'workspace' },
    ...Array.from({ length: 14 }, (_, i) => ({ id: 'n' + i, parentId: 'sub', kind: 'markdown' })),
  ]
  const edges = ['group', 'group', 'folder', 'n13', 'chat', 'other'].map(source => ({ source, target: 'chat' }))
  const result = linkedSources({ nodes, edges }, 'chat')
  assert.deepEqual(result.nodes.map(node => node.id),
    ['group', 'folder', 'n13', 'sub', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'])
  assert.equal(result.truncated, true)
})
