export const themes = [
  { id: 'taiga', name: 'Тайга' },
  { id: 'black', name: 'Оникс' },
  { id: 'sapphire', name: 'Сапфир' },
  { id: 'amethyst', name: 'Аметист' },
  { id: 'amber', name: 'Янтарь' },
  { id: 'titans', name: 'Титаны', animated: true },
  { id: 'oni', name: 'Аниме · Они', animated: true },
  { id: 'club', name: 'Аниме · Клуб', animated: true },
  { id: 'phantom', name: 'Фантом', animated: true },
  { id: 'allin', name: 'Ва-банк', animated: true },
  { id: 'venom', name: 'Яд' },
  { id: 'bite', name: 'Укус', animated: true },
  { id: 'censor', name: 'Цензура' },
  { id: 'cat', name: 'Кот.exe', animated: true },
  { id: 'aurora', name: 'Аврора', animated: true },
  { id: 'synth', name: 'Синтвейв', animated: true },
  { id: 'matrix', name: 'Матрица', animated: true },
  { id: 'anime', name: 'Аниме', animated: true },
];

const legacyAppearanceKey = 'orbiwise-appearance';

export function appearanceKey(workspaceId) {
  return legacyAppearanceKey + (workspaceId ? ':workspace:' + workspaceId : ':picker');
}

export function readAppearance(workspaceId) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(appearanceKey(workspaceId)) ?? localStorage.getItem(legacyAppearanceKey));
  } catch { /* Storage can be disabled or contain an older format. */ }
  return {
    theme: themes.find(item => item.id === saved?.theme) ?? themes[0],
    paused: saved?.paused === true,
  };
}

export function saveAppearance({ theme, paused }, workspaceId) {
  try {
    localStorage.setItem(appearanceKey(workspaceId), JSON.stringify({ theme: theme.id, paused }));
  } catch { /* Keep the current selection in memory. */ }
}
