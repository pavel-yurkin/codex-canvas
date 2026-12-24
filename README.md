# Codex Canvas

A local visual workspace for Codex chats and Markdown notes.

## Canvases and chats

![A product launch canvas with nested folders, Markdown cards, sticky notes, and a Codex chat card](docs/images/canvas.png)

- Open a folder to work with its canvas, file tree, tabs, and graph. Nested frames map to subfolders.
- Chat with Codex in a card. Choose a model and reasoning level, attach images, and work from the card's folder.
- Archive a chat to create a Markdown summary in its folder and move the full transcript and attachments to `chat_archive/`.
- Add color-coded sticky notes, paste images, and draw connections between cards.

On the canvas, `V` (or `1`) selects the cursor. Drag on an empty area to select cards, Shift-click to add or remove a card, and drag the selection to move it. `H` activates the hand tool, and holding Space temporarily pans the board. The zoom controls offer mouse and trackpad navigation, a minimap (`M`), and fit-to-board. Double-click a chat to open it in place. Press `2` for Astra Ultra, `3` for Sol Ultra, `4` for Sol High, or `5` for a sticky note, then click to place the card.

Select a canvas card or frame and drag a corner or edge to resize it. The canvas saves the new size. Chat cards at least 320 × 240 show the latest exchange and a composer once their history is loaded. Click the composer to open the full chat. Images keep their proportions and can also be opened from the button in the card header.

Drag a connection handle to a chat or press `L` and click the source card followed by the chat. Each new chat message includes the current saved content of cards connected by incoming arrows. Markdown, sticky notes, recent chat messages, archived summaries, images, and the canvas cards inside linked frames are supported. The chat shows its incoming context sources. Removing a connection stops sending fresh content from that source, while context from earlier turns remains in the Codex thread. Automatic context includes up to 12 sources and 24,000 text characters, subject to the attachment limits for images.

## Analytics example

![Two independent analyses feed a release decision alongside the source data and worked report](docs/images/analytics.png)

Choose **Пример аналитики** in the folder switcher to create a separate workspace with fictional checkout data, a change log, three chats, and a worked report. Each chat shows a sample exchange and its [linked image](docs/analytics-assets.md). The sample disappears when you send a message and stays out of the transcript and downstream analysis.

1. Select **Вставить запрос** on **01 · Расчёт метрик** to open the chat with an editable draft. Review the prompt and send it. Repeat for **02 · Проверка гипотез**. These two chats can run in parallel.
2. Wait for both answers before sending the prompt in **03 · Решение по релизу**. Compare its conclusion with **Образец отчёта**. The worked report stays outside the linked chat context.
3. To reuse the example, follow the links in **Для своих данных**, replace the two source notes, and save them. The charts, checkout mockup, and worked report are static. Replace or disconnect the example images before analyzing new data. Adjust the prompts and rerun the affected chats, then the final chat. Each step runs when you send a message.

## Nested boards

Select **Доска** in the toolbar and click where you want the link card. You can also choose **Вложенная доска** in the folder switcher for automatic placement.

- **Новая доска** creates a child workspace and opens it. Use the parent button in the header to go up one level. The folder switcher lists children under their parents.
- **Существующая** adds a shortcut without changing the target's parent. To reuse a link, right-click its card, choose **Скопировать ссылку**, and paste it on another local canvas.
- **Убрать ссылку** removes the card. The workspace remains available in the switcher.

Each child has its own folder, layout, and chats. Its files stay out of the parent's folder sync and chat context. The hierarchy is stored in the workspace marker, so moving a parent folder to the Trash leaves these child workspaces intact. Exported link cards use local URLs.

Open **Разбор Android** in the analytics example to compare the two app versions within each acquisition channel. This child board contains additional fictional data, its own chat, and a checklist.

![Android checkout analysis with its own data, mockup, and chat](docs/images/analytics-android.png)

## Markdown and links

![A Markdown note with backlinks open beside the canvas](docs/images/markdown.png)

Markdown cards display the note content and use its first H1 as their title when present. Resize a selected card to reveal more text. At low zoom, unselected cards show their title only. Double-click a note to edit it with live formatting, tabs, and resizable split panes. Type `[[` to find and link a note, then Cmd/Ctrl-click a link to open it. Backlinks list the files that reference the current note.

## Relationship graph

![A connection graph grouping product launch notes by folder](docs/images/graph.png)

Choose **Граф** in the bottom toolbar to see both connections drawn on the canvas and links between Markdown notes. Click a node to highlight its connections or double-click to open the corresponding card. With **По папкам** enabled, click a folder heading to highlight its cards. Click the background to clear the highlight.

Drag nodes or folder groups to arrange the graph. The graph remembers positions separately for its grouped and ungrouped views. **Сбросить раскладку** resets the current view. Connections use straight lines when clear and rounded detours around other folders, cards, and labels where space allows. Routes update when you finish dragging.

To open a board in Obsidian, export its `.canvas` file and place it in the board's folder.

## Run locally

Requires Node.js 24+, pnpm, and a signed-in Codex CLI.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open [127.0.0.1:4321](http://127.0.0.1:4321).

On macOS 13+, install Xcode Command Line Tools and run `./macos/install-launcher.sh`. Open **Codex Canvas** from `~/Applications` to start the server and open the board in its own window.

Run `pnpm test` to check folder synchronization, chat context, graph routing, and the HTTP API. The API test starts a temporary local server with a simulated Codex session.

## Local files

Choose **Выбрать папку…** in the folder switcher to open an existing directory through the native macOS folder picker. Confirm the directory to open its canvas immediately. If the picker is unavailable, you can enter the folder path manually. Codex Canvas loads the folder's `.codex-canvas.json` layout or initializes one on first open. Subfolders appear as nested frames with files inside, and Codex chats appear in the frame for their working directory. Double-click a frame heading to open that folder's own canvas. Hidden entries, dependency folders, symlinks, and internal chat data are skipped. Opening a Codex chat loads its history and saves a Markdown transcript in its working folder.

On macOS, use **Удалить папку…** in a frame's context menu or the trash icon in the folder switcher to move a directory and its contents to the Trash.

**Новая папка** creates a directory under `canvas-workspace-boards/`. The default folder is `canvas-workspace/`. Set `CANVAS_VAULT_DIR` or `CANVAS_WORKSPACES_DIR` when starting the server to use other locations. Previously registered folders keep their workspace IDs. On first reopen, a legacy layout stored outside the folder is copied into the folder if its local layout is missing. The original layout is retained.
