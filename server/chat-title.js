import { shortcutTitle } from '../src/chat-shortcuts.js'

export function needsChatTitle(node) {
  if (node.imported || node.archived) return false
  if (node.autoTitle !== undefined) return node.autoTitle
  if (node.title === 'Новый чат') return true

  // Only migrate older placeholder titles that match the actual shortcut settings.
  if (!node.runDefaults?.model) return false
  const placeholder = shortcutTitle(node.runDefaults).replace(/[\\/:]/gu, '-').slice(0, 90)
  return node.title === placeholder
    || (node.title.startsWith(placeholder) && /^ \d+$/u.test(node.title.slice(placeholder.length)))
}

export function chatTitleInput(text, sourceTitles, hasImage) {
  return {
    firstRequest: Array.from(text.trim()).slice(0, 2400).join(''),
    sourceTitles: sourceTitles.slice(0, 6).map(title => Array.from(title).slice(0, 100).join('')),
    ...(hasImage ? { hasImage: true } : {}),
  }
}

function normalizedTitle(value) {
  return value.replace(/[\p{Cc}]/gu, ' ').replace(/\s+/gu, ' ').trim().normalize('NFC')
}

export function cleanGeneratedTitle(value) {
  const line = typeof value === 'string'
    ? value.trim().replace(/^```[^\r\n]*[\r\n]+/u, '').split(/[\r\n]/u, 1)[0]
    : ''
  const title = normalizedTitle(line.replace(/^[#*`"«“ ]+|[*`"»” .]+$/gu, ''))
  return /[\p{L}\p{N}]/u.test(title) && Array.from(title).length <= 100 ? title : ''
}

export function fallbackChatTitle({ firstRequest, sourceTitles, hasImage }) {
  const line = normalizedTitle(firstRequest.split(/\r?\n/u).find(part => /[\p{L}\p{N}]/u.test(part)) ?? '')
    .replace(/^[#>*` -]+|[*` ]+$/gu, '')
  const text = line || normalizedTitle(sourceTitles[0] ?? '') || (hasImage ? 'Чат по изображению' : 'Обсуждение с Codex')
  const characters = Array.from(text)
  if (characters.length <= 72) return text
  const clipped = characters.slice(0, 71).join('')
  const space = clipped.lastIndexOf(' ')
  return (space > 50 ? clipped.slice(0, space) : clipped).trimEnd() + '…'
}
