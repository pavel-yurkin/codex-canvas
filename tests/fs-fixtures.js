import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function seedLegacyChat(root, fields = {}) {
  const statePath = join(root, '.codex-canvas.json')
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { nodes: [], edges: [] }
  const node = { id: randomUUID(), kind: 'chat', title: 'Legacy chat', path: 'legacy.md', parentId: null,
    x: 0, y: 0, width: 260, height: 150, archived: false, messages: [], ...fields }
  const transcript = join(root, node.path)
  mkdirSync(dirname(transcript), { recursive: true })
  const history = node.messages.map(({ role, text }) => `\n## ${role}\n\n${text}\n`).join('')
  writeFileSync(transcript, '# Переписка\n' + history, { flag: 'wx' })
  state.nodes.push(node)
  writeFileSync(statePath, JSON.stringify(state))
  return node
}

export function tryFileSymlink(t, target, link) {
  try {
    symlinkSync(target, link, 'file')
    return true
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error
    t.diagnostic('File symlink check requires additional permission on this Windows system.')
    return false
  }
}
