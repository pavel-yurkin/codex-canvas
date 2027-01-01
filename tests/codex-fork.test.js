import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createCodexBridge } from '../server/codex.js'

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'orbis-codex-fork-'))
  const binary = join(folder, 'codex.mjs')
  const log = join(folder, 'requests.jsonl')
  await writeFile(binary, `#!/usr/bin/env node
    import { appendFileSync } from 'node:fs'
    import { createInterface } from 'node:readline'
    const send = data => console.log(JSON.stringify(data))
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line)
      if (id === undefined) continue
      appendFileSync(${JSON.stringify(log)}, line + '\\n')
      const source = params.threadId
      let result = {}
      if (method === 'thread/read' || method === 'thread/resume') {
        result.thread = { id: source }
        if (source === 'busy') result.thread.status = { type: 'active' }
      } else if (method === 'thread/start' && params.ephemeral) {
        result = { thread: { id: 'permission-probe-' + id, ephemeral: true },
          approvalPolicy: 'on-request', sandbox: { type: 'readOnly', networkAccess: false } }
      } else if (method === 'thread/unsubscribe') {
        result = { status: 'unsubscribed' }
      } else if (method === 'thread/fork') {
        if (source === 'error') {
          send({ id, error: { message: 'fork failed' } })
          continue
        }
        result.thread = { id: source === 'same' ? source : source + '-copy', ephemeral: source === 'temporary' }
      } else if (method === 'turn/start') {
        result.turn = { id: 'turn1' }
      }
      send({ id, result })
      if (method === 'turn/start') send({ method: 'turn/completed', params: {
        threadId: source, turn: { id: 'turn1', status: 'completed', items: [{ type: 'agentMessage', id: 'a', text: 'OK' }] }
      } })
    }
  `, { mode: 0o700 })
  const codex = createCodexBridge({ binary })
  t.after(async () => {
    codex.close()
    await rm(folder, { recursive: true, force: true })
  })
  const requests = async () => (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  return { codex, folder, requests }
}

test('a persistent fork waits for explicit input and resumes independently', async t => {
  const { codex, folder, requests } = await fixture(t)
  const options = { threadId: 'original', title: 'Ветка', folder }
  const pending = codex.forkThread(options)
  await assert.rejects(codex.forkThread(options), { status: 409 })
  const id = await pending
  assert.equal(id, 'original-copy')
  codex.commitFork(id)
  await codex.discardFork(id)
  assert.equal((await codex.readThread(id)).id, id)
  const creation = await requests()
  assert.deepEqual(creation.find(r => r.method === 'thread/read').params, { threadId: 'original' })
  const fork = creation.find(r => r.method === 'thread/fork').params
  assert.equal(fork.threadId, 'original')
  assert.equal(fork.cwd, folder)
  assert.equal(fork.ephemeral, false)
  assert.equal(fork.excludeTurns, true)
  assert.equal(fork.deferGoalContinuation, true)
  assert.deepEqual(creation.find(r => r.method === 'thread/name/set').params, { threadId: id, name: options.title })
  assert.deepEqual(creation.find(r => r.method === 'thread/unsubscribe').params, { threadId: id })
  assert.ok(!creation.some(r => ['turn/start', 'thread/start', 'thread/archive'].includes(r.method)))
  for (const threadId of [id, 'original']) {
    const result = await codex.run({ threadId, folder, prompt: 'Продолжай' })
    assert.deepEqual(result, { threadId, text: 'OK' })
  }
  const calls = await requests()
  for (const method of ['thread/resume', 'turn/start']) {
    assert.deepEqual(calls.filter(r => r.method === method).map(r => r.params.threadId), [id, 'original'])
  }
})

test('only an uncommitted fork can be archived during rollback', async t => {
  const { codex, folder, requests } = await fixture(t)
  const fork = threadId => codex.forkThread({ threadId, folder })
  await assert.rejects(fork('busy'), { status: 409 })
  await assert.rejects(fork('same'), /отдельную ветку/)
  await assert.rejects(fork('temporary'), /отдельную ветку/)
  await assert.rejects(codex.forkThread({ threadId: 'existing', folder, title: 'Ветка',
    hasThread: id => id === 'existing-copy' }), /отдельную ветку/)
  await codex.discardFork('existing-copy')
  await assert.rejects(fork('error'), /fork failed/)
  await assert.rejects(fork('error'), /fork failed/)
  const id = await fork('original')
  for (const target of ['original', 'same', id, id]) await codex.discardFork(target)
  const calls = await requests()
  assert.ok(!calls.some(r => r.method === 'thread/fork' && r.params.threadId === 'busy'))
  assert.ok(!calls.some(r => r.method === 'thread/unsubscribe'))
  assert.deepEqual(calls.filter(r => r.method === 'thread/archive').map(r => r.params.threadId), [id])
})
