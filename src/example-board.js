import { api, importCanvasFile } from './board.js';

// Use the same import and connection paths as real cards. This example never
// sends a prompt to Codex or requires an account.
export async function createExampleBoard() {
  const parent = await api('/nodes', 'POST', {
    kind: 'frame', title: 'Выходные в горах', parentId: null, x: 0, y: 0, width: 950, height: 590,
  });
  const parentId = parent.id;
  const note = (title, text, y, height, color) => importCanvasFile(
    new File([text], title + '.md', { type: 'text/markdown' }), 'markdown',
    { parentId, x: 26, y, width: 330, height, color },
  );
  const route = await note('Маршрут', [
    '# Маршрут вдоль озера', '', '**Суббота · 8 км**', '',
    '- 08:30 — встреча у станции', '- 10:00 — сосновая тропа', '- 12:30 — привал у озера',
  ].join('\n'), 64, 224, '5');
  const list = await note('Что взять', [
    '# Что взять', '', '- [x] Скачанная карта троп', '- [ ] Вода и обед на двоих',
    '- [ ] Дождевики и аптечка',
  ].join('\n'), 376, 188, '4');
  const task = await api('/nodes', 'POST', {
    kind: 'sticky', title: 'Обратный путь', parentId, x: 474, y: 64, width: 212, height: 150, color: '3',
    text: 'Успеть на поезд в 18:10. Оставить полчаса на дорогу до станции.',
  });
  await api('/nodes', 'POST', {
    kind: 'sticky', title: 'Если дождь', parentId, x: 710, y: 64, width: 214, height: 150, color: '6',
    text: 'Сократить маршрут до старого моста. Переждать дождь в кафе у причала.',
  });
  const chat = await api('/nodes', 'POST', {
    kind: 'chat', title: 'План похода', parentId, x: 474, y: 296, width: 450, height: 268,
    promptTemplate: 'Проверь, успеем ли мы на поезд. Предложи, где сократить маршрут, и дополни список вещей.',
  });
  const arrow = (from, to, sourceHandle, targetHandle, label) => ({
    id: crypto.randomUUID(), source: from.id, target: to.id, sourceHandle, targetHandle, label,
  });
  return api('/edges', 'PUT', { edges: [
    arrow(route, list, 'bottom', 'top', 'Подготовка'),
    arrow(route, chat, 'right', 'left'),
    arrow(list, chat, 'right', 'left'),
    arrow(task, chat, 'bottom', 'top'),
  ] });
}
