# Codex Canvas

Локальный канвас для чатов Codex и заметок Markdown.

## Запуск

Нужны Node.js 24+, pnpm и авторизованный Codex CLI.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Открой [127.0.0.1:4321](http://127.0.0.1:4321).

Для отдельного окна macOS установи приложение командой `./macos/install-launcher.sh`. Нужны Xcode Command Line Tools. Приложение появится в `~/Applications` и будет запускать сервер при открытии.

## Возможности

- Отдельная папка на каждый канвас. Вложенные рамки создают подпапки.
- Чаты Codex, стикеры и изображения на доске. Итог чата сохраняется в Markdown, полная переписка — в `chat_archive/`.
- Markdown с вкладками и двумя панелями, ссылки `[[Заметка]]`, обратные ссылки и граф.

Данные первой доски лежат в `canvas-workspace/`, остальных — в `canvas-workspace-boards/`. Пути можно задать через `CANVAS_VAULT_DIR` и `CANVAS_WORKSPACES_DIR`.
