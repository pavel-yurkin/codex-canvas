# Orbis

A local visual workspace for Codex chats and Markdown notes. Work directly on the canvas or open [chats and notes in tabs](#tabs-and-split-panes) to compare them side by side.

[Run locally](#run-locally) · [Open a folder](#open-a-folder) · [Canvas shortcuts](#canvas-shortcuts) · [Fork a chat](#fork-a-chat) · [Remove a card or file](#remove-a-card-or-file) · [Tab shortcuts](#tab-shortcuts) · [Tables](#tables) · [Try the analytics example](#analytics-example)

## Open a folder

Orbis opens on a folder picker. A canvas appears when you choose a folder. The interface is in Russian.

| Start screen | What happens |
| --- | --- |
| **Открыть папку** | Opens an existing folder in place. On macOS, use the system picker or **Ввести путь** to enter an absolute path. |
| **Новая папка** | Creates an empty folder with its own canvas. |
| **Мои папки** | Reopens a folder and restores its tabs and panes. |
| **Пример аналитики** | Creates a separate [analytics workspace](#analytics-example) with sample files, linked chats, and a child board. |

Use the folder name in the top bar to switch workspaces. **Закрыть папку** returns to the picker and keeps the folder, layout, and drafts. Wait for running Codex requests to finish before switching or closing a folder.

The sidebar lists files, subfolders, and Codex chats. Click the refresh button next to **Содержимое папки** to discover new items. In narrow panes, use the folder panel button at the top left of the canvas to open the sidebar.

## Canvases and chats

![A product launch canvas with nested folders, Markdown cards, sticky notes, and a Codex chat card](docs/images/canvas.png)

- Open a folder to work with its canvas, file tree, tabs, and graph. Nested frames map to subfolders.
- Chat with Codex in a card or a full tab. Choose a model and reasoning level, attach images, and work from the card's folder.
- Select **Конвертировать в .md** to archive a chat. Its tab becomes an editable Markdown summary. The full transcript and attachments move to `chat_archive/`. To continue the conversation, save any summary edits, right-click the card, and choose **Вернуть в работу**.
- Add sticky notes, paste images, and color-code cards, folder frames, and connections.

### Canvas shortcuts

| Key or gesture | Action |
| --- | --- |
| `V` or `1` | Select the cursor. Drag across empty space to select several cards. |
| Shift-click | Add a card to the selection or remove it. Drag the selection to move it. |
| `H` or hold Space | Use the hand tool or pan temporarily. |
| `2`, `3`, `4` | Choose Astra Ultra, Sol Ultra, or Sol High, then click to place the chat. |
| `5` | Choose the sticky note tool, then click to place the note. |
| `L` | Connect two cards by clicking the source and then the destination. |
| `M` | Show or hide the minimap. |
| Delete or Backspace (`⌫`) | [Remove selected cards](#remove-a-card-or-file) or disconnect the selected arrow. |
| Escape | Cancel the current tool or dismiss a dialog. |

The zoom controls offer mouse and trackpad navigation and a button to fit the board in the pane. Drag a selected card's corner or edge to resize it. Orbis saves the new size. Chat cards at least 320 × 240 show the latest exchange and a composer once their history loads. Double-click a chat or click its composer to expand it in place.

### Add files and organize cards

Choose **Папка** and click the canvas to create a subfolder. Click inside an existing frame to nest it. A folder frame shows files from the same directory tree. Use **Доска** for a [separate workspace](#nested-boards) with its own canvas.

Opening a folder uses its original files. Importing creates a **copy** in the open folder or the frame where you drop it. Drag in UTF-8 `.md` or `.markdown` files up to 2 MiB each, or use **Markdown** in the toolbar. Drop or paste PNG, JPEG, GIF, WebP, or AVIF images up to 8 MiB each. Use the image card's header button to open a larger preview. Sticky notes save to Markdown 300 ms after you stop typing or when you leave the text box.

Select or right-click a card, folder heading, or connection to open its color palette. Shift-click several cards to color them together. Choose one of six swatches or click the rainbow ring (**Свой цвет**) to use the system picker or enter a six-digit HEX code. Confirm a custom color with Enter or the checkmark. The crossed circle (**По умолчанию**) clears the assigned color.

Orbis saves colors in the board layout and includes them in `.canvas` exports. They also appear on the minimap and in the relationship graph. Coloring a folder leaves its contents unchanged.

### Fork a chat

To try a different follow-up, wait for the current reply to finish and click **Разветвить** in the chat header. On a card or in a narrow pane, look for the fork icon with the tooltip **Разветвить чат**. For an archived chat, choose **Вернуть в работу** first.

Orbis places a new card near the original in the same folder. From a tab, it also opens the copy in the adjacent pane. If both panes are already open, the other pane keeps its existing tabs.

![The original chat on the left still has its draft. The copy on the right continues with a different question.](docs/images/chat-fork.png)

The copy has a separate Codex thread with the conversation through the last message. It starts with the same model settings, its own transcript and copies of sent attachments. Unsent text and pending attachments stay in the original. Forking an empty chat creates a second empty card without starting a Codex session.

**Both chats can edit the same project files.** Incoming links point to the same [sources](#connect-sources-to-a-chat), so both chats receive later changes to those sources. Outgoing links stay with the original.

### Chat controls

Use the model picker beside **Отправить** in a card or tab to change the model for that chat. Wide composers also show reasoning effort. On narrower cards, open **Настройки запуска** in the expanded chat to change it.

Click the lightning bolt (**Ускорение**) to toggle [Fast mode](https://developers.openai.com/codex/speed/). For models that also offer **Ultrafast**, the bolt opens a menu with **Обычная скорость** (standard), **Fast** (one filled bolt), and **Ultrafast** (two filled bolts). The Codex model catalog determines which speeds are available. Switching to a model that lacks the selected speed resets it to standard. Speed and reasoning effort are independent. Faster modes can use more of your allowance.

### Connect sources to a chat

Drag a connection handle from a source to a chat, or press `L` and click the source followed by the chat. Open **Контекст** to review incoming sources. When you send a message, Orbis reads the saved sources again. For a multi-step analysis, wait for the upstream chats to finish and send the next prompt yourself.

| Source | What Orbis sends |
| --- | --- |
| Markdown note, sticky note, or archived chat | Saved text or the archived summary |
| Chat | Recent messages |
| Image | An image attachment within the remaining upload allowance |
| Folder frame created in Orbis | Visible child cards, including cards in nested frames |
| Folder discovered during sync or another file type | A path relative to the chat's working folder |

Orbis reads direct connections first, then expands linked frames. It skips hidden cards and links to other boards. Automatic context includes up to 12 sources, 6,000 characters per source, and 24,000 characters in total. Direct uploads and linked images share a limit of five images, 8 MiB per image, and 15 MiB combined. Removing an arrow stops future updates through that connection. Earlier turns remain in the Codex thread.

### Remove a card or file

Select a card and press **Delete** or **Backspace** (`⌫` on Mac). You can also click the trash icon next to the color palette or right-click a card. While editing text, these keys only edit the text.

| Goal | Steps | Result |
| --- | --- | --- |
| Remove a card from this board | Leave **Убрать с канваса** selected and press Enter. Shift-click several cards first to remove them together. | The files and chats stay in the folder. The cards stay hidden after refresh and leave the graph, exports, and linked frame context. |
| Restore a card | Click the crossed-out eye beside it in **Содержимое папки**, or right-click and choose **Вернуть на канвас**. | Orbis restores the position, size, and color. Redraw any removed connections. |
| Move a file to the macOS Trash | Select one visible file, press Delete, press ↓ to choose **Удалить файл**, then Enter to confirm **В Корзину**. Press Escape to cancel. | The actual file moves to the Trash. This affects every registered canvas that uses it. |

**In the folder tree**, Delete and Backspace act on the focused item. If the file is already hidden, the dialog goes straight to the Trash confirmation. Press Escape to cancel or use the crossed-out eye to restore the card.

File deletion is available for individual files, images, Markdown notes, and sticky notes. Orbis saves pending Markdown edits first. Resolve save conflicts and wait for active requests in affected folders to finish. Hiding a chat or archived summary preserves the conversation and any open tab.

**Folders and board links have separate actions.** Removing a [board link](#nested-boards) leaves its destination intact. Confirming **Удалить папку…** on a folder frame moves the directory and all its contents to the macOS Trash. To remove an arrow alone, select it and press Delete or Backspace.

## Tabs and split panes

Select a chat in the folder tree or click **Во вкладке** in its card header. Narrow cards show only the tab icon. You can also Cmd/Ctrl-click a chat or Markdown card to open its tab. Double-click a chat card to expand it in place. In a chat tab, **На канвас** takes you back to the card. If the card is hidden, **Вернуть на канвас** restores it.

The card and tab share one Codex thread, message draft, attachments, settings, and linked sources. You can switch tabs or close the chat tab while Codex works. The reply continues and the card stays on the canvas. Wait for the reply to finish before switching workspaces.

| Task | How to do it |
| --- | --- |
| Find a chat or note | Click **+** in the pane where you want it, then search by title. Choosing a tab from the other pane moves it here. |
| Start a chat | Choose **+** → **Новый чат**. Its card appears at the root of the workspace. To start in a subfolder, place a chat card inside its frame. |
| Continue a conversation in two panes | [Fork the chat](#fork-a-chat) from its tab. Send a different follow-up in each pane. |
| Work beside the canvas | Right-click a chat or Markdown card and choose **Открыть рядом с канвасом**, or drag its tab to the right edge of the workspace. |
| Arrange two panes | Drag tabs within or between panes. Drag the divider to resize, double-click it for equal widths, or select **Объединить панели** to return to one pane. |
| Protect a tab | Right-click it and choose **Закрепить вкладку**. Click the pin to unpin it before closing. The canvas tab always stays open. |
| Close or restore tabs | Middle-click to close a tab. Right-click a tab to close others, close tabs to its right, or choose **Открыть закрытую вкладку**. If a Markdown file can't be saved, you'll be prompted before it closes. |

Each workspace remembers tab order, active tabs, pins, the divider position, and up to 20 recently closed tabs. The browser and macOS app keep separate layouts. Switching folders preserves chat drafts and unsent images. Reloading the page in the same browser tab keeps the draft text, but you need to reattach unsent images. Wait for **Сохранено** on edited notes before reloading.

### Tab shortcuts

The macOS app lists these commands in **Вкладки**. Orbis also accepts Ctrl in place of ⌘. Browsers may reserve these shortcuts for browser tabs.

| macOS | Action |
| --- | --- |
| `⌘T` | Find a chat or note, or start a chat |
| `⌘W` | Close the active unpinned tab |
| `⇧⌘T` | Reopen the last closed tab |
| `⇧⌘[` / `⇧⌘]` | Switch to the previous or next tab |

Use `Ctrl+Tab` or `Ctrl+Shift+Tab` to cycle through both panes. `⌘1` through `⌘9` or `Ctrl+1` through `Ctrl+9` select tabs by position, starting in the left pane.

With the tab strip focused, use `←` / `→` to navigate, `Home` / `End` to jump to the first or last tab in that pane, and `Alt+Shift+←` / `Alt+Shift+→` to reorder. Press `Shift+F10` to open the tab menu or `Delete` to close an unpinned chat or note.

## Analytics example

![Two independent analyses feed a release decision alongside the source data and worked report](docs/images/analytics.png)

Choose **Пример аналитики** on the start screen or in the folder switcher to create a separate workspace with fictional checkout data, a change log, three chats, and a worked report. Each chat shows a sample exchange and its [linked image](docs/analytics-assets.md). The sample disappears when you send a message and stays out of the transcript and downstream analysis.

To compare two analyses, open **01 · Расчёт метрик** in a tab and drag it to the right edge. Click **+** above the canvas on the left and choose **02 · Проверка гипотез**. Both chats now have their own composer and context. You can switch the left pane back to the canvas at any time.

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

Markdown cards use the first nonempty top-level H1 as their title, falling back to the file title. Hover over the heading to see the file title. Below 55% zoom, unselected cards show only their titles. Select a card for a preview at any zoom, or zoom in to read the visible cards. Resize a card to reveal more text.

Double-click a note to edit it with live formatting. Type `[[` to find and link another note. **Обратные ссылки** lists the files that reference the current note.

In the editor, **⌘-click on macOS** or **Ctrl-click on Windows and Linux** opens a link, including inside a table. Click the underlined label. Note links open in Orbis, and web links open in your browser. A plain click places the cursor and reveals the Markdown so you can edit the label or address.

Markdown notes and archived chat summaries save automatically 750 ms after you stop typing. Use `⌘S` or `Ctrl+S` to save immediately. Closing a tab or switching workspaces also triggers a save. Before sending a chat message, Orbis saves pending edits to linked notes so Codex receives the latest text.

If another editor changed the file, autosave pauses and preserves your draft. Copy any edits you want to keep before choosing **Загрузить с диска** to reload the external version. A chat that needs an unsaved source waits for you to resolve the conflict and send again.

### Tables

Open a note with a Markdown table or choose **Вставить таблицу** in the editor toolbar to insert a three-column table. Click a cell to edit it. The other cells keep their formatting and links. Text wraps inside cells and wide tables scroll horizontally within the pane.

![A launch plan with wrapped text, a right-aligned numeric column and links to supporting notes](docs/images/markdown-table.png)

| Key | Action |
| --- | --- |
| `Tab` / `Shift+Tab` | Move to the next or previous cell. Tab in the last cell adds a row. |
| `Enter` | Move down in the same column, adding a row at the bottom. |
| `⌘Enter` on macOS or `Ctrl+Enter` elsewhere | Continue writing below the table. |

Use **Разметка** to edit the Markdown directly, including column separators and alignment markers. The live grid supports top-level GitHub Flavored Markdown tables with a header and divider row. Tables inside lists or quotes keep their Markdown syntax. Typing a literal pipe in a grid cell inserts `\|` in the file.

## Relationship graph

![A connection graph grouping product launch notes by folder](docs/images/graph.png)

Choose **Граф** in the bottom toolbar to see both connections drawn on the canvas and links between Markdown notes. Click a node to highlight its connections or double-click to open the corresponding card. With **По папкам** enabled, click a folder heading to highlight its cards. Click the background to clear the highlight.

Drag nodes or folder groups to arrange the graph. The graph remembers positions separately for its grouped and ungrouped views. **Сбросить раскладку** resets the current view. Connections use straight lines when clear and rounded detours around other folders, cards, and labels where space allows. Routes update when you finish dragging.

### Export to Obsidian

Choose **Экспорт .canvas** in the top bar and save the file in the workspace folder to keep relative paths valid. The JSON Canvas file includes visible cards, folder groups, manual connections, and assigned colors. It references files on disk. Keep the referenced files alongside it when moving the board. Sticky notes export as text, board links use local Orbis URLs, and chats whose history has yet to load export as title cards. Open a chat before exporting to include its transcript reference.

## Run locally

Install Node.js 24+ and pnpm. Sign in to the Codex CLI for chat history and live conversations. You can open folders and edit notes in the browser even if the CLI is unavailable.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open [127.0.0.1:4321](http://127.0.0.1:4321) and [choose a folder](#open-a-folder). For hot reload, leave the server on port 4321 and run `pnpm dev` in another terminal. Vite proxies `/api` to that server.

Run `pnpm test` to check the HTTP API, folder sync, card removal, exports, chat forks and context, Markdown tables, autosave, tabs, and graph routing. Tests use temporary folders and simulate Codex requests and Trash operations. See [Verification](docs/verification.md) for isolated server checks, browser tests and reproducible benchmarks.

### macOS app

On macOS 13+, install Xcode Command Line Tools. After building, run `./macos/install-launcher.sh` and open **Orbis** from `~/Applications`. Keep the project directory in place. The app reuses an Orbis server on port 4321 if its legacy folder matches. To start its own server, the launcher needs both Node.js and the Codex CLI. If it cannot find them, set the [executable paths](#configuration-and-older-folders) when running the installer.

To update, let requests finish, save your work and quit Orbis. Run `pnpm install --frozen-lockfile` and `pnpm build` in the updated checkout. Rerun the installer if the launcher or its settings changed.

Server changes such as chat forking require a server restart. Reloading the window with `⌘R` only refreshes the interface. If the app's LaunchAgent is running, restart it with `launchctl kickstart -k "gui/$(id -u)/local.codex-canvas.server"` before reopening Orbis. For a manually started server, stop the old process and run `pnpm start` again.

The installer preserves existing launcher settings and the WebKit data store. When migrating the original Codex Canvas launcher for this checkout, it backs up the old app under `~/Library/Application Support/Codex Canvas/LauncherBackup.*/`.

## Local files

A workspace is a folder with its own canvas. A direct link such as `/?workspace=<id>` opens a registered folder. Opening the root URL shows the folder picker without creating a default board.

| Location | Contents |
| --- | --- |
| `.codex-canvas.json` in each opened folder | Card metadata and positions, connections, colors, hidden cards, sticky note text, and loaded chat messages |
| `canvas-workspace-boards/` | Folders created by Orbis, each with a `.codex-canvas-workspace.json` identity marker |
| `canvas-workspace-boards/.projects/` | Registrations for folders opened in place |
| `chat_archive/` inside a chat's folder | Archived transcripts and attachments |
| Browser or app storage | Tab layouts, pins, recent closures, graph positions, and drafts |

Subfolders appear as nested frames. Double-click a frame heading to open the folder as its own workspace. Sync skips hidden entries, `node_modules`, symlinks, and internal chat data. Codex chats appear in their working folders. Opening a chat loads its history and saves a Markdown transcript there.

On macOS the trash icon in the folder switcher moves the **actual directory and its contents** to the Trash. Use **Закрыть папку** to leave a workspace while keeping the files in place.

### Configuration and older folders

The legacy `canvas-workspace/` folder stays out of **Мои папки** and keeps the `default` ID. Open it with **Открыть папку** or use the [previous board link](http://127.0.0.1:4321/?workspace=default) if it already contains `.codex-canvas.json`.

For older folders registered under `.projects/`, Orbis copies the previous layout into the folder on first reopen if the local layout is missing. It keeps the original copy and workspace ID.

| Variable | Purpose |
| --- | --- |
| `PORT` | Loopback port for a manually started server. The launcher expects 4321. |
| `CANVAS_VAULT_DIR` | Legacy folder path, defaulting to `canvas-workspace/` in this checkout. |
| `CANVAS_WORKSPACES_DIR` | Storage for created folders and registrations on a manually started server. Defaults to the legacy path with `-boards` appended. Keep the two roots separate and outside each other. |
| `CANVAS_CODEX_BIN` | Path to the Codex CLI when it is outside `PATH`. |
| `CANVAS_NODE_BIN` | Path to the Node.js executable for the macOS launcher. |
| `CODEX_HOME` | Custom Codex home directory. |

For the macOS app, set `CANVAS_VAULT_DIR`, `CANVAS_NODE_BIN`, `CANVAS_CODEX_BIN`, or `CODEX_HOME` when running the installer to override saved launcher settings.
