import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const threadIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu

// Codex leaves zero-length lock files behind. On Windows, a positioned
// read of the first byte fails with EBUSY while the writer holds that range.
// Never create, lock, truncate or remove the file to check it.
async function held(path) {
  let file
  try {
    file = await open(path, 'r')
    await file.read(Buffer.alloc(1), 0, 1, 0)
    return false
  } catch (error) {
    if (error.code === 'ENOENT') return false
    if (error.code === 'EBUSY') return true
    throw error
  } finally {
    await file?.close()
  }
}

export async function lockedChatIds(nodes, codexHome, ownsWriter) {
  if (process.platform !== 'win32') return []
  const directory = join(codexHome, 'thread-writer-locks')
  const names = new Set(await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  }))
  const candidates = nodes.filter(node => node.kind === 'chat' && !node.archived
    && threadIdPattern.test(node.threadId) && names.has(node.threadId + '.lock') && !ownsWriter(node.threadId))
  const locked = []
  for (let i = 0; i < candidates.length; i += 12) {
    await Promise.all(candidates.slice(i, i + 12).map(async ({ id, threadId }) => {
      if (await held(join(directory, threadId + '.lock')) && !ownsWriter(threadId)) locked.push(id)
    }))
  }
  return locked
}
