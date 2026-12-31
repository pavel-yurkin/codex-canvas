export const themes = [
  { id: 'taiga', name: 'Тайга' },
  { id: 'black', name: 'Оникс' },
  { id: 'oni', name: 'Аниме · Они', animated: true },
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

export const appearanceKey = 'orbiwise-appearance';

export function readAppearance() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(appearanceKey));
  } catch { /* Storage can be disabled or contain an older format. */ }
  return {
    theme: themes.find(item => item.id === saved?.theme) ?? themes[0],
    paused: saved?.paused === true,
  };
}

export function saveAppearance({ theme, paused }) {
  try {
    localStorage.setItem(appearanceKey, JSON.stringify({ theme: theme.id, paused }));
  } catch { /* Keep the current selection in memory. */ }
}
