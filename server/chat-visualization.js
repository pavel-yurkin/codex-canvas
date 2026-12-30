import { relative, resolve, sep } from 'node:path'
import { hasChatVisualization } from '../src/chat-markup.js'
import { isProjectSegment, readCanvasMarkdown, vaultPathKey } from './canvas-items.js'
import { inside } from './folder-layout.js'

// Keep the sandbox even when the preview URL is opened outside its iframe.
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'Content-Security-Policy': [
    'sandbox allow-scripts', "default-src 'none'", "frame-ancestors 'self'", "base-uri 'none'",
    "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "worker-src 'none'",
    "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:',
  ].join('; '),
}

function readVisualization({ board, root }, chatId, reference, excludedRoots) {
  if (!reference || reference.length > 4096 || !/\.html?$/iu.test(reference)
    || reference.split(/[\\/]/u).includes('..')) return null
  const windowsDrive = sep === '\\' && /^[a-z]:[\\/]/iu.test(reference)
  if ((!windowsDrive && /^[a-z][a-z0-9+.-]*:/iu.test(reference))
    || (sep === '\\' && reference.slice(windowsDrive ? 2 : 0).includes(':'))) return null
  const chat = board.getNode(chatId)
  if (chat.kind !== 'chat' || !chat.messages.some(message =>
    message.role === 'assistant' && hasChatVisualization(message.text, reference))) return null

  const file = resolve(board.getChatFolder(chatId), reference)
  if (!inside(root, file) || !vaultPathKey(relative(root, file)).split(sep).every(isProjectSegment)
    || excludedRoots.some(folder => inside(vaultPathKey(folder), vaultPathKey(file)))) return null

  // The same bounded UTF-8 reader as notes rejects symlinks and non-regular files.
  return readCanvasMarkdown(file)
}

export function sendChatVisualization(res, workspace, chatId, reference, excludedRoots) {
  let html
  let status = 404
  try {
    html = readVisualization(workspace, chatId, reference, excludedRoots)
  } catch (error) {
    if (error.status === 413 || error.status === 415) status = error.status
  }
  if (html != null) {
    res.writeHead(200, headers)
    return res.end(html)
  }
  const message = status === 413 ? 'Файл больше 2 МБ.'
    : status === 415 ? 'Для просмотра нужен HTML в кодировке UTF-8.'
    : 'Проверь, что HTML-файл остался в папке проекта.'
  res.writeHead(status, headers)
  res.end(`<!doctype html><html lang="ru"><meta charset="utf-8">
    <style>body{color-scheme:light dark;color:CanvasText;background:Canvas;font:15px/1.5 system-ui;margin:1.5rem}</style>
    <strong>Не удалось открыть визуализацию</strong><br>${message}</html>`)
}
