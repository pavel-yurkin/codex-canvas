import { chatPresets } from '../src/chat-presets.js'

function invalid(message) {
  return Object.assign(new Error(message), { status: 400 })
}

// Keep identifiers compatible with the turn API, including when Codex is offline.
export function validateChatModel(model, effort) {
  if (model !== undefined && (typeof model !== 'string' || !/^\w[\w./:-]{0,119}$/.test(model))) {
    throw invalid('Некорректная модель Codex.')
  }
  if (effort !== undefined && (typeof effort !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(effort))) {
    throw invalid('Некорректный уровень рассуждений Codex.')
  }
}

export function readChatDefaults({ kind, chatPreset, runDefaults }) {
  if (chatPreset === undefined && runDefaults === undefined) return
  if (kind !== 'chat') throw invalid('Настройки Codex доступны только для чата.')
  if (chatPreset !== undefined) {
    if (runDefaults !== undefined) throw invalid('Выбери пресет или укажи параметры чата отдельно.')
    const preset = chatPresets.find(option => option.id === chatPreset)
    if (!preset) throw invalid('Неизвестный пресет чата.')
    return { model: preset.model, effort: preset.effort }
  }
  if (!runDefaults || typeof runDefaults !== 'object' || Array.isArray(runDefaults)
    || runDefaults.model === undefined || Object.keys(runDefaults).some(key => key !== 'model' && key !== 'effort')) {
    throw invalid('Укажи модель Codex и при необходимости глубину рассуждений.')
  }
  const { model, effort } = runDefaults
  validateChatModel(model, effort)
  return effort === undefined ? { model } : { model, effort }
}
