import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { lockedChatIds } from './writer-locks.js'

test('Windows writer detection reports only externally locked chats and clears on release', {
  skip: process.platform !== 'win32',
}, async t => {
  const home = await mkdtemp(join(tmpdir(), 'orbiwise-writer-locks-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const directory = join(home, 'thread-writer-locks')
  const chat = id => ({ id, kind: 'chat', threadId: randomUUID() })
  const owned = chat('owned')
  const stale = chat('stale')
  const held = [chat('first'), chat('second'), owned, { ...chat('archived'), archived: true },
    { ...chat('other'), kind: 'markdown' }, { ...chat('invalid'), threadId: 'not-a-uuid' }]
  const nodes = [...held, stale, chat('absent'), { id: 'new', kind: 'chat' }]
  const scan = () => lockedChatIds(nodes, home, threadId => threadId === owned.threadId)
  await mkdir(directory)
  const file = node => join(directory, node.threadId + '.lock')
  await writeFile(file(stale), '')

  // Model Codex's empty files with real byte-range locks in another process.
  const writer = spawn('python.exe', ['-I', '-S', '-c', [
    'import msvcrt, sys',
    'files = [open(path, "xb") for path in sys.argv[1:]]',
    'for file in files: msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)',
    'print("ready", flush=True)',
    'sys.stdin.read()',
  ].join('\n'), ...held.map(file)], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const done = once(writer, 'close')
  try {
    const [ready] = await Promise.race([once(writer.stdout, 'data'), done])
    assert.equal(String(ready).trim(), 'ready')
    assert.deepEqual((await scan()).sort(), ['first', 'second'])
  } finally {
    writer.stdin.end()
    await done
  }
  assert.deepEqual(await scan(), [])
  assert.deepEqual((await readdir(directory)).sort(), [...held, stale].map(node => node.threadId + '.lock').sort())
})
