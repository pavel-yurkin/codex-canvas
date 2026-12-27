import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGeneratedImageCache } from '../server/images.js'

test('generated image cache expires while idle and cancels superseded timers', async t => {
  // Freeze Date separately so reloading proves the timer actually evicted the entry.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(Date, 'now', () => 12345)
  let calls = 0
  const cache = createGeneratedImageCache({
    async listGeneratedImages() { return [{ id: String(++calls), result: 'data' }, { id: 'empty' }] },
  })
  const load = () => cache.get('work', 'thread')
  const [first, repeated] = await Promise.all([load(), load()])
  assert.deepEqual(first, [{ id: '1', savedPath: null, result: 'data' }])
  assert.equal(first, repeated)
  t.mock.timers.tick(1000)
  cache.delete('work', 'thread')
  const next = await load()
  assert.equal(next[0].id, '2')
  t.mock.timers.tick(19_999)
  assert.equal(await load(), next)
  t.mock.timers.tick(1)
  assert.equal((await load())[0].id, '3')
})

test('generated images stay scoped and bounded and a failed lookup can be retried', async () => {
  let calls = 0
  const cache = createGeneratedImageCache({
    async listGeneratedImages() {
      if (++calls === 1) throw Error('unavailable')
      return [{ id: String(calls), savedPath: 'image.png' }]
    },
  })
  await assert.rejects(cache.get('a', 'thread'), /unavailable/)
  for (const workspace of ['a', 'b', 'c', 'd', 'a']) await cache.get(workspace, 'thread')
  assert.equal(calls, 6)
  assert.deepEqual(await cache.get('a', 'thread'), [{ id: '6', savedPath: 'image.png', result: null }])
})
