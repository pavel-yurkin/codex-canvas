<img src="docs/images/orbiwise.png" alt="" align="right" width="82">

# Orbiwise

Orbiwise is a local visual workspace for Markdown notes, Codex chats, websites, XLSX workbooks and presentations. Connect files to a conversation or keep a website open beside your notes. The interface is in Russian.

[Windows app](#windows-app) · [Run locally](#run-locally) · [macOS app](#macos-app) · [Open a folder](#open-a-folder) · [Appearance](#appearance)

| On the canvas | In a chat | In a tab |
| --- | --- | --- |
| [Canvas shortcuts](#canvas-shortcuts) | [Quick chats](#quick-chats) | [Open a website](#open-a-website-without-creating-a-card) |
| [Web links](#web-links) | [Follow-up messages](#follow-up-messages) | [Tabs and split panes](#tabs-and-split-panes) |
| [Pin a card](#pin-a-card) | [Chat open in Codex](#when-a-chat-is-open-in-codex) | [Spreadsheets](#spreadsheets) |
| [Remove a card or file](#remove-a-card-or-file) | [Connect sources](#connect-sources-to-a-chat) | [Present slides](#present-slides) |
| [Markdown notes](#markdown-and-links) | [Chat controls](#chat-controls) | [Tab shortcuts](#tab-shortcuts) |

![A weekend hike board with Markdown files, two sticky notes and a chat with three sources](docs/images/canvas.png)

## Windows app

Install Git, Node.js 24+, pnpm, the .NET 8 SDK, and Microsoft Edge WebView2 Runtime. Install Python 3.9+ for spreadsheets and sign in to Codex for chat. Clone the `windows` branch and run the installer in PowerShell.

```powershell
git clone --branch windows --single-branch https://github.com/pavel-yurkin/orbiwise.git
Set-Location orbiwise
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\windows\Install-Orbiwise.ps1
```

Open the **Orbiwise** desktop shortcut. It starts the local server when needed and opens Orbiwise in its own WebView2 window. The installer stores the app in `%LOCALAPPDATA%\Orbiwise`. Keep the checkout in place.

**Updating an existing installation**

1. Save your work, wait for running chats to finish and close the app.
2. Run `git pull --ff-only origin windows` in the `windows` checkout. Run the installer above again to update the WebView2 window as well as the interface.
3. Restart the local server to pick up server changes. If you started it from a terminal, stop it there with `Ctrl+C` and run `pnpm start` again. If the launcher started the old server in the background, restarting Windows before reopening the shortcut also loads the new version.

The Windows app uses **Ctrl+1** through **Ctrl+4** for quick chats, **C** for canvas connections, and the Windows Recycle Bin for files and folders. The `main` branch is the macOS version.

## Run locally

Install **Git**, **Node.js 24+** and **pnpm**. The commands below run the Windows branch in a browser. If the desktop app is already serving the same checkout, open [the local address](http://127.0.0.1:4322) directly.

```sh
git clone --branch windows https://github.com/pavel-yurkin/orbiwise.git
cd orbiwise
```

Run these commands from the project root.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open [http://127.0.0.1:4322](http://127.0.0.1:4322) in your browser. Keep the terminal running while you work. The server listens on the local machine. You can draw, organize files and edit Markdown without a Codex account.

| Feature | What you need |
| --- | --- |
| [Codex chats](#chat-controls) and conversation history | A signed-in Codex CLI. Set `CANVAS_CODEX_BIN` if `codex` is outside your executable search path. |
| [XLSX preview and editing](#spreadsheets) | Python 3.9+ with its standard library. |
| [PDF slides](#present-slides) | Poppler with `pdfinfo` and `pdftoppm`. |
| [PowerPoint and OpenDocument slides](#present-slides) | Poppler and LibreOffice with `soffice`. |
| Native folder picker, file manager and Trash | Available on Windows and macOS. On other systems, enter an absolute folder path and manage files in your file manager. |

**Try it in a fresh folder.** Choose **Новая папка**, enter a name, create the folder and click **Создать пример** on the empty board. The example creates two Markdown files, two sticky notes and a chat about a weekend hike. Open **Контекст** to inspect the chat’s sources. To try another model, [place a quick chat](#quick-chats) on the same board. For a longer walkthrough, try the [analytics example](#analytics-example).

**Working with existing files.** Opening a folder edits files in place. Orbiwise saves [board metadata](#local-files) inside the folder. By default, new folders created in Orbiwise live in `canvas-workspace-boards/` inside this checkout. Back them up before moving or deleting the project.

### macOS app

For the macOS version, clone the `main` branch. On macOS 13 or later, install Xcode Command Line Tools. After `pnpm build`, run these commands from the project root to open Orbiwise in its own window.

```sh
./macos/install-launcher.sh
open "$HOME/Applications/Orbiwise.app"
```

The installer builds a launcher that points to this checkout. Keep the checkout in place. To install beside the source files instead, run `ORBIWISE_APP_DIR="$PWD" ./macos/install-launcher.sh`.

The app reuses an Orbiwise server at `127.0.0.1:4322` when its [legacy folder](#configuration-and-older-folders) matches. Otherwise, if the port is free, the app starts a user LaunchAgent. Starting that service requires both Node.js and the Codex CLI. The launcher checks the ChatGPT app and standard Homebrew and system locations. If your terminal finds both executables but the launcher cannot, pass their paths to the installer.

```sh
CANVAS_NODE_BIN="$(command -v node)" CANVAS_CODEX_BIN="$(command -v codex)" ./macos/install-launcher.sh
```

The service logs to `~/Library/Logs/Orbiwise/server.log` and can keep running after you quit Orbiwise. To update the project, finish any active requests, save your work and quit the app. Run `pnpm install --frozen-lockfile` and `pnpm build` in the updated checkout. Rerun the installer if the launcher or its settings changed.

- **Interface changes** appear after a reload with `⌘R`.
- **Server changes** require a restart. For the running LaunchAgent, use `launchctl kickstart -k "gui/$(id -u)/local.orbiwise.server"`. For a manually started server, stop the process and run `pnpm start` again.
- **Changed executable or folder paths** take effect when the launcher starts its service again. If the previous LaunchAgent is still loaded, quit the app, run `launchctl bootout "gui/$(id -u)/local.orbiwise.server"` and reopen Orbiwise.

Orbiwise uses the app identifier `local.orbiwise.launcher` and service `local.orbiwise.server`. It can run alongside Orbis. Both applications use the same layout file when you choose the same directory. To avoid competing writes, edit a given folder in only one app at a time.

### Development and tests

For hot reload, keep `pnpm start` running on port 4322 and run `pnpm dev` in a second terminal. Open [http://127.0.0.1:5174](http://127.0.0.1:5174). Vite proxies `/api` to the server.

Make sure your shell can find `python.exe` on Windows or `python3` on macOS and Linux. Run `pnpm test` to check the server and client logic using temporary folders and simulated Codex requests and Trash operations. After building, run `pnpm test:browser` with Chrome, Python, Poppler and LibreOffice installed. On macOS and Linux, the presentation test also needs `zip`. See [Verification](docs/verification.md) for individual checks, isolated test folders and benchmarks.

## Open a folder

The first launch opens a folder picker. On subsequent launches Orbiwise reopens the last folder you used, with its tabs, split panes and canvas camera in place. If that folder is unavailable, choose another folder in the picker.

| Start screen | What happens |
| --- | --- |
| **Открыть папку** | Opens an existing folder in place. On Windows and macOS, use the system picker or **Ввести путь** to enter an absolute path. |
| **Новая папка** | Creates an empty folder with its own canvas. |
| **Мои папки** | Reopens a folder and restores its tabs and panes. |
| **Пример аналитики** | Creates a separate [analytics workspace](#analytics-example) with sample files, linked chats, and a child board. |

Use the folder name in the top bar to switch workspaces. **Закрыть папку** returns to the picker and keeps the folder, layout and drafts. The next launch will show the picker until you open a folder again. Save or discard pending XLSX edits and wait for running Codex requests to finish before switching or closing a folder.

The folder menu keeps the top-level board for the current hierarchy under **Основная доска**, even while a subfolder is open. Separate hierarchies appear under **Другие доски**. Use the chevron to browse a folder's immediate subfolders, then click a folder name to open its own canvas. This works the first time you visit a subfolder. The back arrow beside the current folder returns to the previous board or goes to its parent when there is no previous board.

Use the copy icon beside **Показать в Проводнике** in the folder panel to copy the full path of the current folder, such as `C:\Projects\balance` or `C:\Projects\balance\mobs`.

In the Windows app, click **Новое окно** to the right of the current folder and select a canvas. In a narrow window, the button appears as an arrow leaving a square. Choose **Выбрать другую папку…** to open an unlisted folder or create one in the new window. You can minimize or close either window independently. Selecting an open folder from **Новое окно** brings its existing window to the front.

To hide a folder from the switcher, click **…** beside its name and choose **Убрать из списка**. This only changes the menu in the current app or browser profile. The open folder stays open, and its files, chats and child workspaces remain available.

Choose **Скрытые папки** in the switcher and click a folder to restore it without leaving the current workspace. Reopening it from **Мои папки** or the folder picker also puts it back in the menu.

The sidebar lists files, subfolders, and Codex chats. Vertical guide lines mark each expanded folder level. Click the refresh button next to **Содержимое папки** to discover new items. In narrow panes, use the folder panel button at the top left of the canvas to open the sidebar.

Right-click empty space in the sidebar and choose **Создать папку**, even when the list is empty. The new folder goes in the workspace root under **Содержимое папки**, or inside the folder shown under **В этой папке**. To create a subfolder directly, right-click a folder row and choose **Создать подпапку**. Enter a name and press Enter. Orbiwise creates the directory on disk and adds a frame to the canvas.

## Appearance

Open **Тема оформления** in the top bar to preview the available themes. Use the mouse or press the arrow keys to browse, Home or End to jump, Enter to select, and Escape to close the menu.

Each workspace remembers its own theme and animation setting. Choose different themes to tell your open workspaces apart. If you open the same workspace in two windows, changes to its appearance carry over to both. The folder picker has separate settings. New workspaces start with your previously saved global theme or **Тайга** by default.

For a plain canvas with a fine dot grid, choose **Тайга** (green), **Оникс** (black), **Сапфир** (blue), **Аметист** (purple) or **Янтарь** (orange).

A play icon marks animated themes. In **Титаны**, two giant mechs face off across a cloud of luminous mist. **Аниме · Клуб** features eight women in a neon nightclub, and **Аниме · Они** features a horned character under a red moon. **Фантом** has a skull in blue flames and **Ва-банк** deals a fan of aces. The original **Аниме** dance is also available.

Select an animated theme to reveal the pause or play button beside the picker. If your system uses reduced motion, Orbiwise keeps the scene still and disables this button.

## Canvases and chats

- Open a folder to work with its canvas, file tree, tabs, and graph. Nested frames map to subfolders.
- Chat with Codex in a card or a full tab. Choose a model and reasoning level, attach images, and work from the card's folder.
- While Codex is answering, [send a clarification or queue another request](#follow-up-messages).
- Select **Сохранить переписку в .md** to save a copy of the conversation in its working folder. Select **Конвертировать в .md** to archive a chat and turn its tab into an editable Markdown summary. To continue the conversation, save any summary edits, right-click the card, and choose **Вернуть в работу**.
- Add sticky notes, paste images, and color-code cards, folder frames, and connections.

### Canvas shortcuts

| Key or gesture | Action |
| --- | --- |
| `V` | Select the cursor. The same physical key works in the Russian layout (`М`). Drag across empty space to select several cards. |
| Shift-click | Add a card to the selection or remove it. Drag the selection to move it. |
| `H` or hold Space | Use the hand tool or pan temporarily. |
| `Ctrl+1` / `⌘1` | Choose GPT-6.3 Astra Ultra, then click the canvas to place a new chat. |
| `Ctrl+2` / `⌘2` | Choose GPT-6.2 Sol Ultra, then click the canvas to place a new chat. |
| `Ctrl+3` / `⌘3` | Choose GPT-6.2 Sol Normal, then click the canvas to place a new chat. |
| `Ctrl+4` / `⌘4` | [Assign the fourth quick chat](#quick-chats). This button starts empty. |
| `Ctrl+Shift+,` / `⌘,` | Configure the four quick chat buttons for this folder. |
| `P` | [Draw](#draw-on-the-board) on the canvas. |
| `5` | Choose where to place a Markdown file, then enter its name. |
| `6` | Choose **Папка**, then click the canvas to place a folder frame. |
| `C` | Connect two cards by clicking the source and then the destination. |
| `F` | Pin or unpin the selected canvas card. With no single card selected, choose a card after pressing `F`. |
| `G` | Open the [relationship graph](#relationship-graph). |
| `N` | Choose the sticky note tool, then click to place the note. |
| `T` | Open **Таблица** to create or import an XLSX workbook. |
| `0` | Fit the whole board or relationship graph in the pane. |
| Double-click the canvas background | Open the new chat dialog. Double-click empty space inside a folder frame to open that folder's canvas. |
| `M` | Show or hide the minimap. |
| Delete or Backspace (`⌫`) | [Delete selected files and chats](#remove-a-card-or-file) after confirmation, or disconnect the selected arrow. |
| Escape | Cancel the current tool or dismiss a dialog. |

Zoom with the mouse wheel or a trackpad pinch. If you previously selected trackpad navigation, hold `Ctrl` or `⌘` while scrolling to zoom. Drag a selected card's corner or edge to resize it. Orbiwise saves the new size.

Card titles keep their screen size as you zoom. At a distant zoom, they appear as compact labels using the card's assigned color or the theme's card background. A chat open for writing in Codex keeps its yellow warning label.

### Chat cards

A collapsed chat shows only its title. Long titles wrap and the text size adjusts to the space available. Hover over the card or press `Tab` to reach its controls. From there you can rename the chat, fork it, open it in a tab or continue in Codex.

![Two collapsed chat cards, one with its controls visible, beside a chat open in Codex](docs/images/chat-cards.png)

A chat card at least 320 × 240 shows the latest exchange and a composer once its history loads. Double-click the card or click its composer to expand the conversation in place. A [yellow outline](#when-a-chat-is-open-in-codex) marks a chat that another Codex session has open for writing.

### Draw on the board

Press `P` or choose **Рисовать**. Pick a color and width, then drag to draw. To remove a drawing, press `E` while the drawing toolbar is active and drag across the strokes. Hold Space to pan and press Escape to return to the cursor. Strokes stay in board coordinates when you move a card.

![Drawing tools on a board with linked notes and a chat](docs/images/drawing.png)

| While drawing | Action |
| --- | --- |
| `B` / `I` | Pen / highlighter |
| `R` / `O` | Rectangle / ellipse. Hold Shift for a square or circle. |
| `D` / `A` | Line / arrow. Hold Shift to snap to 45° increments. |
| `E` | Erase entire strokes. |
| `[` / `]` | Decrease / increase width. |
| `⌘Z` / `⌘Shift+Z` | Undo / redo drawing gestures. On Windows and Linux use Ctrl in place of ⌘. |

Use **Связь** for arrows that follow cards and create links. Arrows drawn with the drawing tools stay on the drawing layer.

### Web links

Paste one HTTP or HTTPS address while the canvas is active, or choose **Ссылка** in the bottom toolbar and enter an address. The card displays the title, description and cover supplied by a public page. YouTube cards show the video title, channel and thumbnail. The play button opens the original video. A direct link to a supported image previews the image itself.

When a site does not provide a title, the card shows the source or a recognizable type, such as a Google document or PDF. Use **Переименовать ссылку** in the card menu to set a title yourself. Double-click the card to open the page in an Orbiwise tab. The card menu also offers **Открыть во вкладке** and **Открыть рядом с канвасом**. Click the arrow to open the original address in your external browser.

Connect the card directly to a chat to include its URL in **Контекст**. Select the card and press Delete to remove it and its canvas connections. Web links export as URL cards in `.canvas` files.

#### Open a website without creating a card

1. In the pane where you want the site, click **+** or press `Ctrl+T`.
2. Paste the address into **Введите URL**, the first field, and press `Enter`. A bare domain such as `example.org` uses HTTPS. The second field, **Поиск по папке**, searches your workspace.
3. To keep the page beside the board, choose **Разделить рабочую область**. You can also drag its tab to the other pane.

![New tab menu with a web address entered above the workspace search field](docs/images/web-menu.png)

Choose **Открыть сайт** for a blank tab. Press `Ctrl+L` to select the address and `Esc` to discard an unsubmitted edit. Orbiwise accepts HTTP and HTTPS addresses without an embedded username or password. You can pin, close and reopen a website tab like a document tab.

| Where you open the site | What to expect |
| --- | --- |
| Windows desktop app | WebView2 uses a separate website profile. Sign in there if needed. The address follows navigation, and the toolbar has Back, Forward, Reload and Stop. Downloads and device permissions are disabled. |
| Orbiwise in a browser | Sites run in a sandboxed frame. The address bar keeps the URL you entered. Some sites block embedding or sign-in. |

Choose **↗** to open the address in your regular browser. If you want to send the URL to Codex, create a [link card](#web-links) on the canvas and connect it to the chat.

### Connect files

Drag from any side of a card onto another card, or press `C` and click the two cards in sequence. Double-click a connector to edit its label. Select the connector and press Delete to disconnect it.

- Between two notes, Orbiwise appends a relative Markdown link to the source file. The destination shows the source in **Обратные ссылки**. A note connected to an image or another regular file also gets a relative link.
- Connecting a note and a chat in either direction adds the note to the chat's **Контекст** and puts a link to the chat in the note. These `?workspace=…&node=…` links open inside Orbiwise. The conversation history stays intact.
- Follow a link in the card preview with a click. In the editor, use ⌘-click or Ctrl-click. Open **Граф** to explore both manual connections and links typed into notes.
- Renaming or moving a file in Orbiwise updates links it created. Disconnecting the last arrow for that link removes its unchanged, standalone line. Orbiwise preserves handwritten links, edited lines and note text when you hide a card. Check paths yourself after moves in other apps.

### Add files and organize cards

Choose **Папка** or press `6`, then click the canvas to create a subfolder. Click inside an existing frame to nest it. A folder frame shows files from the same directory tree. Use **Доска** for a [separate workspace](#nested-boards) with its own canvas.

With the cursor tool active, click empty space inside a folder frame to select it, then drag a resize handle to adjust its size. Click a card inside the frame to select that item. Double-click the empty area to open the folder as its own canvas.

Drag a file card into a folder frame to move the file there, or drag it outside the frames to move the file to the board's root folder. The position near the top center of the card determines the destination. You can drag an image card by the picture itself. Files discovered during sync keep their original names, and a conflicting name stops the move. Dragging a selection of several cards changes their positions within their current folders.

Choose **Markdown** or press `5`, then click the canvas where you want the note. The **Новая заметка** dialog selects a suggested name in **Имя файла** so you can replace it by typing. Enter a name with or without `.md`, then press Enter or click **Создать** to create the file and card. Click inside a folder frame to save the note there. Press Escape or choose **Отмена** to cancel. Double-click the new card to start writing.

Use **Переименовать файл** in a Markdown card header or context menu to change the file name on disk. Type a new name with or without the extension. Orbiwise keeps the original `.md` or `.markdown` extension, the note's H1 and its canvas connections. It updates the links it generated for those connections.

Opening a folder uses its original files. Importing creates a **copy**. Drag UTF-8 `.md` or `.markdown` files up to 2 MiB each onto the canvas or into a frame. To use the file picker, choose **Markdown** and click **Импорт…** in the hint, or Shift-click **Markdown**.

Drop or paste PNG, JPEG, GIF, WebP, or AVIF images up to 8 MiB each. Use the image card's header button to open a larger preview. Sticky notes save to Markdown 300 ms after you stop typing or when you leave the text box.

Select or right-click a card, folder heading, or connection to open its color palette. Shift-click several cards to color them together. Choose one of six swatches or click the rainbow ring (**Свой цвет**) to use the system picker or enter a six-digit HEX code. Confirm a custom color with Enter or the checkmark. The crossed circle (**По умолчанию**) clears the assigned color.

Orbiwise saves colors in the board layout and includes them in `.canvas` exports. They also appear on the minimap and in the relationship graph. Coloring a folder leaves its contents unchanged.

### Spreadsheets

The grid editor supports local **.xlsx** files only. For a workbook stored online, export an XLSX copy first. Edits stay in the local copy.

Choose **Таблица** in the bottom toolbar or press `T` on the canvas.

- **Новая XLSX** saves a workbook in the current folder, adds its card and keeps the canvas active.
- **Открыть файл** imports a copy and opens that copy in a tab. You can also drag an XLSX file into a folder frame to import it there.
- To edit the original workbook in place, open the folder that contains it.

Click a preview cell to start editing inside the card, or choose **Редактировать на канвасе** in its header. Click the arrow to continue in a tab. For a split view, right-click the card and choose **Открыть рядом с канвасом**.

**Workbook formatting.** Both editors display font sizes, bold and italic text, alignment, wrapping and thin bottom borders from the file. If a worksheet hides gridlines, Orbiwise displays it on a white background. Long, left-aligned text without wrapping can extend into empty cells to the right, stopping at the next value, image or fill.

**Row and column sizes.** Drag the right edge of a column header to adjust its width, or the bottom edge of a row header to adjust its height. This works in the canvas editor and in a spreadsheet tab. Orbiwise autosaves the sizes in the XLSX file so Excel can use them when it opens the workbook.

![A local sales workbook with four revenue cells selected and their sum and mean shown below](docs/images/spreadsheet-xlsx.png)

Click a cell and type to replace its contents. Double-click or press `F2` to edit. Press `Enter` to move down, `Tab` to move right or `Escape` to cancel the current edit. Use the formula bar for longer values and formulas, and enter an address such as `B12` or `A2:C30` in the address box to jump to a range. Drag or Shift-click to select cells. Copy and paste tab-separated blocks, check the selection count, sum and mean, or switch worksheets along the bottom.

- **Autosave** writes finished edits to the XLSX about 650 ms after you stop editing. The canvas editor and tab share the same draft, and new edits queue while a save is in progress. Use **Сохранить XLSX**, `⌘S` or `Ctrl+S` to save immediately. If the file changed on disk, Orbiwise pauses autosave and keeps your draft. Copy any pending values you want to keep before confirming a reload with **Обновить таблицу**.
- **Undo and redo** work on individual draft edits and recent saved batches during the current editing session. Saved batches use a limited history in the server's memory. Reopening the workbook or restarting the server can clear that history.
- **Formulas** such as arithmetic, `SUM`, `AVERAGE` and `IF` recalculate as you edit. The formula bar shows the original formula. Orbiwise uses the saved result when it cannot evaluate a formula and requests recalculation in Excel on open. Start a value with an apostrophe to enter text literally.
- **Pictures** can be pasted or dropped into a cell, or selected with **Вставить изображение в ячейку**. Use PNG or JPEG up to 4 MiB each. Saving embeds the picture as a cell value in the XLSX file. Excel versions with **Place in Cell** display it in the same cell.
- **Fill colors** are available in a spreadsheet tab. Select a cell or range and click **Заливка** next to the file name. Choose a preset or a custom color, or use **Без заливки** to clear it. Saving writes the fill to the XLSX file for Excel.
- **Limits** include 32 MiB per file, 100,000 populated cells per workbook, 32,767 characters per cell, 5,000 cells per copy or paste and 5,000 changes per save. Large or complex workbooks can hit additional size and processing limits.

**Ask about a workbook.** Save the file, connect its card directly to a chat and check **Контекст**. Orbiwise includes a sample of saved cells from `A1:H8` on each sheet. For a question about the full dataset, ask Codex to read the workbook at the linked path and name the sheet, range and calculation you need. For the example above, try “Sum revenue in I2:I17 by channel and compare the last two weeks.”

**Ask Codex to edit a workbook.** Connect the XLSX directly to a chat whose working folder contains the file. Specify the sheet and cells to update. Orbiwise saves pending edits before sending the prompt. The workbook is edited in place, preserving existing formulas and pictures in other cells. The canvas refreshes saved values after the turn and keeps edits you made while Codex was working.

### Present slides

Open a folder with **PPTX, PPT, ODP or PDF** files to see a presentation card for each file. To import a copy (up to 64 MiB per file), choose **Импортировать презентацию** at the top of the folder sidebar or drag a file onto the canvas. Drop it inside a folder frame to save the copy there.

![PowerPoint presentation connected to a Markdown outline on the canvas](docs/images/presentation-canvas.png)

Use the arrows on a card to preview slides. Double-click the preview or click **На весь экран** in its header to present the current slide. The controls fade away when the pointer is still. Move the pointer to bring them back.

- Press **←** or **→** to go back or forward. **Home** and **End** jump to the first and last slides. Click the left third of the screen to go back, or click further right to advance.
- Open **Лента слайдов** to choose a nearby slide. Press **Esc** to end the show. The canvas and tab keep showing the selected slide.
- Choose **Открыть в отдельной вкладке** or right-click and choose **Открыть рядом с канвасом** to keep your notes or chat in another pane. Press **F** in the focused slide viewer to enter or leave full screen.

![Full-screen presentation with the thumbnail strip visible](docs/images/presentation-viewer.png)

The viewer renders static slides locally. It leaves the original file unchanged. Use the source application for editing, transitions, animations and video. If fonts or layout differ, try exporting to PDF first. After editing a file externally, use **Обновить содержимое папки** or reopen the show. A Markdown connection gives you a clickable link to the presentation. Connecting a chat supplies the file path. The automatic context does not include slide text or images.

See [Run locally](#run-locally) for the required tools. The server checks its executable search path, standard macOS installation locations and the local Codex runtime. A host that restricts native fullscreen still shows slides across the app window.

### Quick chats

On Windows, use `Ctrl+1` through `Ctrl+4`. The first three slots use the presets below, and slot 4 starts unassigned. Open settings with `Ctrl+Shift+,`.

1. **Choose a model.** Press `Ctrl+1`, `Ctrl+2` or `Ctrl+3` on Windows, or use `⌘1` through `⌘3` on macOS. You can also click the matching button at the bottom of the canvas. Orbiwise brings the canvas into focus and highlights your choice.
2. **Click where you want the chat.** Click inside a folder frame to use that folder as the chat’s working directory. Click outside all frames to use the workspace root.
3. **Start typing.** Orbiwise focuses the message box and generates a title from the conversation. To set your own title, click the pencil in the chat card header. The canvas stays open at the current zoom. Choose **Во вкладке** to move the conversation into a tab.

Before clicking the canvas, choose another model to switch presets. Press `Esc`, `V` or the same shortcut again to cancel. Orbiwise sends your prompt to Codex when you submit it. The conversation is stored in Codex, with a Markdown copy available through **Сохранить переписку в .md**.

| Shortcut | Initial model | Reasoning effort |
| --- | --- | --- |
| `Ctrl+1` / `⌘1` | GPT-6.3 Astra | Ultra |
| `Ctrl+2` / `⌘2` | GPT-6.2 Sol | Ultra |
| `Ctrl+3` / `⌘3` | GPT-6.2 Sol | Normal (`medium`) |
| `Ctrl+4` / `⌘4` | Unassigned | Opens settings |

![A new Sol Normal chat ready for typing inside the June report folder, beside a sales note and a sticky note](docs/images/quick-chat-placement.png)

In this example, `Ctrl+3` or `⌘3` followed by a click inside **Отчёт за июнь** creates the chat in that folder. To include the sales figures in the next prompt, click **Добавить контекст** and choose **Продажи**. Placing cards side by side leaves them unconnected. See [what each connection sends](#connect-sources-to-a-chat).

#### Customize a quick chat

Press `Ctrl+Shift+,` on Windows or `⌘,` on macOS, click the gear, or right-click a quick chat button. Choose an action and click **Сохранить**. Settings apply to this workspace in the current app or browser profile.

| Action | What the shortcut does |
| --- | --- |
| **Всегда новый** | Lets you place a fresh chat each time. This is the default for the first three slots. |
| **Создать и привязать** | Lets you place one chat. Later presses open that conversation in a tab. |
| **Чат из папки** | Opens the conversation you select, even if its card is hidden. |
| **Не назначено** | Opens settings so you can assign the button later. |

If a shortcut opens an old conversation and you want to place new cards, set that button to **Всегда новый**. To restore the defaults, click **Сбросить** and then **Сохранить**. Changing a binding keeps the original chat and its files. If you archive or delete a linked chat, its button offers to assign a chat again.

If your browser reserves a shortcut, use the buttons on the canvas. The number keys `1`–`4` alone leave the active tool unchanged. Model choices depend on your signed-in Codex account.

![Quick chat settings with three model presets and one unassigned button](docs/images/chat-shortcuts-settings.png)

### Fork a chat

To try a different follow-up, wait for the current reply to finish and click **Разветвить** in the chat header. On a card or in a narrow pane, look for the fork icon with the tooltip **Разветвить чат**. For an archived chat, choose **Вернуть в работу** first.

Orbiwise places a new card near the original in the same folder. From a tab, it also opens the copy in the adjacent pane. If both panes are already open, the other pane keeps its existing tabs.

The copy has a separate Codex thread with the conversation through the last message. It starts with the same model settings and copies of sent attachments. Unsent text and pending attachments stay in the original. Forking an empty chat creates a second empty card without starting a Codex session.

**Both chats can edit the same project files.** Incoming links point to the same [sources](#connect-sources-to-a-chat), so both chats receive later changes to those sources. Outgoing links stay with the original.

### Chat controls

Under **Настройки запуска** → **Режим работы**, choose **Планирование** for a read-only turn. In **Выполнение**, the **По умолчанию Codex** approval setting uses the local Codex permission profile and approval rules for the chat's working folder. This applies when you start or resume a chat, including when you return from planning. Choose **Спрашивать при запросе** to review approvals yourself using the same permission profile.

When Codex asks for additional access, review the listed filesystem paths or network access in the chat. **Разрешить до конца запроса** grants the displayed permissions for the current turn. Review [linked sources](#connect-sources-to-a-chat) before sending a message.

Use the model picker beside **Отправить** in a card or tab to change the model for that chat. Wide composers also show reasoning effort. On narrower cards, open **Настройки запуска** in the expanded chat to change it.

Click the lightning bolt (**Ускорение**) to toggle [Fast mode](https://developers.openai.com/codex/speed/). For models that also offer **Ultrafast**, the bolt opens a menu with **Обычная скорость** (standard), **Fast** (one filled bolt), and **Ultrafast** (two filled bolts). The Codex model catalog determines which speeds are available. Switching to a model that lacks the selected speed resets it to standard. Speed and reasoning effort are independent. Faster modes can use more of your allowance.

### Follow-up messages

While Codex is answering, use the composer in the chat card or tab. The hint under the composer shows what `Enter` will do.

| What you want to do | How to do it |
| --- | --- |
| Clarify the current request | Press `Enter` when the send button says **Уточнить ответ**. For example, add “Start at the station” while Codex plans a walk. |
| Start a separate request after this reply | Press `Ctrl+Enter` (`⌘Enter` on macOS) or click **Добавить в очередь**. |
| Remove a waiting message | Click **×** beside the message in **В очереди**. |
| Add a line to the draft | Press `Shift+Enter`. |

![Two queued requests and a draft clarification in the same composer](docs/images/chat-queue.png)

While the chat is connecting, `Enter` adds your message to the queue. Queued requests run one at a time in the order shown. When you reopen Orbiwise, the queue waits for **Повторить отправку**. If the last send was interrupted, check the conversation first to avoid sending it twice.

### When a chat is open in Codex

On Windows, Orbiwise checks which chats another Codex session has open for writing before displaying the board. A chat can still be busy after Codex finishes answering. Look for a yellow outline on its [card](#chat-cards) and a lock in the folder tree or tab strip.

| Banner | What to do |
| --- | --- |
| **Чат открыт в Codex** | Click **Открыть в Codex** to continue in the desktop app. You can read the conversation and edit your draft in Orbiwise. Sending stays disabled while the chat is busy. |
| **Чат был открыт в Codex** | The live check is unavailable. Orbiwise restored the last known status from the past 24 hours. If you have closed the chat in Codex, click **×** beside the warning to enable a manual retry. |

Orbiwise checks again when you return to the window and every five seconds during normal operation. When the chat is free, you choose when to send. Opening Codex or dismissing a warning keeps your draft and attachments in Orbiwise.

If the second banner persists after an update, check that you have restarted the [local server](#windows-app). Reloading the page refreshes the interface but leaves the running server in place.

For a task that needs your signed-in Chrome tabs, open the conversation in Codex, select **@Chrome** and approve the site there. The desktop app and its browser extension manage Chrome access. [Set up the Chrome extension](https://learn.chatgpt.com/docs/chrome-extension) or [open a website directly in Orbiwise](#open-a-website-without-creating-a-card).

### Formulas and charts in replies

Chat cards and tabs render inline math such as `\(\sigma\)` and display math such as `\[\frac{\sigma}{\sqrt n}\]`. Dollar delimiters also work. Code spans and code blocks keep the original text. Orbiwise loads KaTeX locally when a formula first appears.

When Codex includes a visualization, wait for the reply to finish and click **Открыть визуализацию**. Orbiwise opens the current HTML file in an isolated viewer. Close it with **×** or Escape. Opening the transcript alone does not run the file.

The viewer supports self-contained UTF-8 HTML files up to 2 MiB inside the workspace. Relative paths start in the chat's working folder. External scripts and network requests are blocked, so charts that require an online library may be incomplete.

### Connect sources to a chat

Right-click one or more cards and choose **Обсудить с Codex**. From the Markdown editor, choose **Обсудить** to put a new chat beside the note. Orbiwise connects the selected sources automatically.

For an existing chat, draw a connection or choose **Добавить контекст** in the chat to search by name or path. Open **Контекст** to review, navigate to or disconnect sources.

Orbiwise sends each source with the first message after you connect it. Before later messages, it checks the saved sources again. If nothing has changed, it sends just your message and any files you attached manually. If you edit one note, Orbiwise sends its updated text and short references to the other sources. It can reuse the previous context after you reopen the chat. For a multi-step analysis, wait for the upstream chats to finish and send the next prompt yourself.

| Source | What Orbiwise sends |
| --- | --- |
| Markdown note, sticky note, or archived chat | Saved text or the archived summary |
| Chat | Recent messages |
| Image | An image attachment within the remaining upload allowance |
| Web link | The full URL |
| Folder frame created in Orbiwise | Visible child cards, including cards in nested frames |
| Directly connected XLSX | Path and a preview of saved cells A1–H8 from each worksheet, including formulas, within the text budget |
| Directly connected UTF-8 text, data or source file in a supported format, up to 512 KiB | Text and path. Examples include TXT, CSV, JSON, Python, TypeScript, Rust and C++. |
| Folder discovered during sync, larger file or other file type | A path relative to the chat's working folder |

Orbiwise reads direct connections first, then expands linked frames. It skips hidden cards and links to other boards. Automatic context includes up to 12 sources, 6,000 characters per source, and 24,000 characters in total. Direct uploads and linked images share a limit of five images, 8 MiB per image, and 15 MiB combined. Removing an arrow stops future updates through that connection. Earlier turns remain in the Codex thread.

### Remove a card or file

Select a file or chat and press **Delete** or **Backspace** (`⌫` on Mac), or click the trash icon next to the color palette. **В Корзину** moves the listed files to the Windows Recycle Bin or macOS Trash. Review the paths in the dialog before confirming. Press Escape to cancel. While editing text, these keys only edit the text.

| Goal | Steps | Result |
| --- | --- | --- |
| Delete one or more files or chats | Shift-click to select multiple cards, then press Delete and confirm **В Корзину**. | Orbiwise removes the files from all registered boards that use them. A chat includes its transcript, local sent attachments and any archived summary. |
| Delete a chat without a local file | Select the chat, press Delete and confirm **Удалить чат**. | Orbiwise removes the card without downloading its history. |
| Delete a web link card | Select the link card, press Delete and confirm **Удалить ссылку**. | Orbiwise removes the URL card and its canvas connections. |
| Hide a card and keep the file | Right-click and choose **Скрыть с канваса…**, then confirm. | Files stay in the folder. Hidden cards leave the graph, exports and linked frame context. |
| Restore a card | Click the crossed-out eye beside it in **Содержимое папки**, or right-click and choose **Вернуть на канвас**. | Orbiwise restores the position, size, and color. Redraw any removed connections. |

**In the folder tree**, Delete and Backspace act on the focused file or chat, including hidden items. On other systems, use **Скрыть с канваса…** to keep a card off the board or remove the file in your file manager and refresh the folder.

Deleting a chat closes its tabs. Its session stays in Codex. Orbiwise remembers the deleted session ID in this workspace and skips it during folder sync. Forks remain independent. Hiding a chat or archived summary preserves the conversation and any open tab.

File deletion covers spreadsheets, presentations, images, Markdown notes, sticky notes and other documents. Orbiwise saves pending Markdown edits before removal. Save or discard pending XLSX edits and resolve any save conflicts. Before removing a chat, copy any unsent draft and let requests on the affected boards finish. If a move fails, the dialog lists the remaining items for retry.

You can move an unrelated file to the Trash while Codex is working in the same folder. A file included in an active request's canvas context stays protected until the request finishes, even if you disconnect its card during the turn. This also applies to files included through a linked folder frame. If a file was moved or deleted in another app, use **Скрыть с канваса…** to clear the old card from view. Use **Обновить содержимое папки** to find a moved file at its new location within the workspace.

**Folders and board links have separate actions.** Removing a [board link](#nested-boards) leaves its destination intact. After requests on the affected boards finish, **Удалить папку…** on a folder frame moves the directory and its contents to the Windows Recycle Bin or macOS Trash. To remove an arrow alone, select it and press Delete or Backspace.

## Tabs and split panes

Select a chat in the folder tree or click **Во вкладке** in its card header. Narrow cards show only the tab icon. You can also Cmd/Ctrl-click a chat, Markdown, spreadsheet or presentation card to open its tab. Double-click a chat card to expand it in place. In a chat tab, **На канвас** takes you back to the card. If the card is hidden, **Вернуть на канвас** restores it.

Use the pencil next to a chat title to rename it. Leave the name field empty when creating a chat to get a title based on the first request and its linked cards. A name you enter takes precedence over automatic naming.

The card and tab share one Codex thread, message draft, attachments, settings, and linked sources. You can switch tabs or close the chat tab while Codex works. The reply continues and the card stays on the canvas. Wait for the reply to finish before switching workspaces.

| Task | How to do it |
| --- | --- |
| Open a website | Click **+** and paste the address into [**Введите URL**](#open-a-website-without-creating-a-card). |
| Find a chat, note, workbook or presentation | Click **+** and enter its title in **Поиск по папке**. Choosing a tab from the other pane moves it here. |
| Start a chat | Choose **+** → **Новый чат**. Its card appears at the root of the workspace. To start in a subfolder, place a chat card inside its frame. |
| Continue a conversation in two panes | [Fork the chat](#fork-a-chat) from its tab. Send a different follow-up in each pane. |
| Work beside the canvas | Right-click a chat, link, Markdown, spreadsheet or presentation card and choose **Открыть рядом с канвасом**, or drag its tab to the right edge of the workspace. |
| Arrange two panes | Drag tabs within or between panes. Drag the divider to resize, double-click it for equal widths, or select **Объединить панели** to return to one pane. |
| Protect a tab | Right-click it and choose **Закрепить вкладку**. Click the pin to unpin it before closing. The canvas tab always stays open. |
| Close or restore tabs | Middle-click to close a tab. Right-click a tab to close others, close tabs to its right, or choose **Открыть закрытую вкладку**. If a Markdown file can't be saved, you'll be prompted before it closes. |

Each workspace remembers tab order, active tabs, website addresses and titles, pins, the focused pane, the divider position and up to 20 recently closed tabs. It also restores the canvas position and zoom, expanded chat card, folder panel, minimap, drawing tools and graph view. Each graph layout has its own camera.

Notes and chats reopen near the last reading position. Workbooks remember the worksheet and active cell. Presentations remember the slide. A restored slideshow fills the window if the system requires a new gesture to enter native fullscreen. One-time actions such as creating or deleting cards are never resumed.

Each browser profile and desktop app keeps its own session. Draft messages, unsent images and chat settings stay in local IndexedDB across restarts. Restoring a chat never sends a message. If persistent storage is blocked, the app can only keep what the current session allows. Wait for **Сохранено** on edited notes before quitting.

### Pin a card

Choose **Закрепить** immediately before **Граф** in the canvas toolbar or press `F`. If one card is selected, this pins or unpins it. Otherwise, click a card or folder frame to pin it, or press Escape to cancel. Tabs for documents on the canvas also have a pin button in their toolbar.

You can keep as many cards pinned as you need. The first panel opens in the upper-left corner. More panels open alongside it or slightly lower, depending on the window size. Drag a heading to move that panel. Click a panel to bring it forward, or open **Закреплённые карточки** from a panel header and choose one from the list. All pins stay open across tabs, folders and the folder picker. Orbiwise restores their saved positions when the app reopens. The original cards keep their positions and folders.

Each panel shows a read-only preview. For XLSX, choose a worksheet to see cells A1–H8. For presentations, use the arrows to change slides. Click **Показать на канвасе** to return to the original card or **Открепить панель** to dismiss that preview. The front panel refreshes automatically. Any panel can be refreshed with **Обновить карточку**.

### Tab shortcuts

The macOS app lists its tab commands in **Вкладки**. Browsers may reserve these shortcuts for browser tabs.

| Windows | macOS | Action |
| --- | --- | --- |
| `Ctrl+T` | `⌘T` | Open the tab picker to enter a web address, search the folder or start a chat |
| `Ctrl+L` | `⌘L` | Select the address of the active website tab |
| `Ctrl+W` | `⌘W` | Close the active unpinned tab |
| `Ctrl+Shift+T` | `⇧⌘T` | Reopen the last closed tab |
| `Ctrl+Shift+[` / `Ctrl+Shift+]` | `⇧⌘[` / `⇧⌘]` | Switch to the previous or next tab |

Use `Ctrl+Tab` or `Ctrl+Shift+Tab` to cycle through both panes. Select tabs by position, starting in the left pane, with `Ctrl+Shift+1` through `Ctrl+Shift+9` on Windows or `Ctrl+1` through `Ctrl+9` on other platforms. `⌘5` through `⌘9` also select tabs. The first four Command shortcuts control [quick chats](#quick-chats).

With the tab strip focused, use `←` / `→` to navigate, `Home` / `End` to jump to the first or last tab in that pane, and `Alt+Shift+←` / `Alt+Shift+→` to reorder. Press `Shift+F10` to open the tab menu or `Delete` to close an unpinned document or chat.

## Analytics example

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

## Markdown and links

![A Markdown note beside a Codex chat with connected sources](docs/images/markdown.png)

Markdown cards use the first nonempty top-level H1 as their title, falling back to the file title. Hover over the heading to see the file title. Below 55% zoom, unselected cards show only their titles. Select a card for a preview at any zoom, or zoom in to read the visible cards. Resize a card to reveal more text.

Double-click a note or click its pencil button to edit it directly on the canvas. Click outside the card, move keyboard focus away or switch windows to save immediately and return to the preview. Moving the pointer alone keeps the editor open. You can use the formatting toolbar or rename the file while editing.

Click the arrow to continue in a tab with the same draft. If saving fails, reopen the card to recover your edits. Type `[[` to find and link another note. **Обратные ссылки** lists the files that reference the current note.

Use `<mark>important text</mark>` for yellow highlights in chat, Markdown previews and the live Markdown editor, including inside table cells. Tags inside code spans and fenced code blocks remain literal.

In the editor, **⌘-click on macOS** or **Ctrl-click on Windows and Linux** opens a link, including inside a table. Click the underlined label. Note links open in Orbiwise, and web links open in your browser. A plain click places the cursor and reveals the Markdown so you can edit the label or address.

Markdown notes and archived chat summaries save automatically 750 ms after you stop typing. Use `⌘S` or `Ctrl+S` to save immediately. Closing a tab or switching workspaces also triggers a save. Before sending a chat message, Orbiwise saves pending edits to linked notes so Codex receives the latest text.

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

![The hike notes, chat and sticky notes in the graph](docs/images/graph.png)

Choose **Граф** in the bottom toolbar to see both connections drawn on the canvas and links between Markdown notes. Click a node to highlight its connections or double-click to open the corresponding card. With **По папкам** enabled, click a folder heading to highlight its cards. Click the background to clear the highlight.

Drag nodes or folder groups to arrange the graph. The graph remembers positions separately for its grouped and ungrouped views. **Сбросить раскладку** resets the current view. Connections use straight lines when clear and rounded detours around other folders, cards, and labels where space allows. Routes update when you finish dragging.

### Export to Obsidian

Choose **Экспорт .canvas** in the top bar and save the file in the workspace folder to keep relative paths valid. The JSON Canvas file includes visible cards, folder groups, manual connections, and assigned colors. It references files on disk. Keep the referenced files alongside it when moving the board. Sticky notes export as text, web links keep their original URLs, board links use local Orbiwise URLs, and chats without a local Markdown file export with their title. Freehand drawings and shapes stay in `.orbiwise-drawing.json`. Back up that file with the workspace to keep your drawings. The JSON Canvas export omits the drawing layer.

## Local files

A workspace is a folder with its own canvas. A direct link such as `/?workspace=<id>` takes precedence over the remembered folder. The root URL resumes the last available session without creating a default board. Use [the folder picker](http://127.0.0.1:4322/?picker) to choose a different folder.

| Location | Contents |
| --- | --- |
| `.codex-canvas.json` in each opened folder | Card metadata and positions, connections, colors, hidden cards, sticky note text, loaded chat messages and IDs of Codex sessions removed from this workspace |
| `.orbiwise-drawing.json` in a folder with drawings | Strokes and shapes for that board, up to 20,000 strokes and 16 MiB |
| `canvas-workspace-boards/` | Folders created by Orbiwise, each with a `.codex-canvas-workspace.json` identity marker |
| `canvas-workspace-boards/.projects/` | Registrations for folders opened in place |
| `chat_archive/` inside a chat's folder | Archived transcripts and attachments |
| Browser or app storage | Last folder, appearance, canvas view, tab layouts, website addresses and titles, pins, recent closures, reading positions, graph layouts, quick chat bindings and the last known chat locks. IndexedDB stores drafts, attachments and queued messages. XLSX drafts use session storage. |
| `WebTabs/` in the Windows installation folder | The WebView2 profile for website tabs, including website sign-ins, separate from the Orbiwise interface and your regular browser. |

Subfolders appear as nested frames. Double-click the heading or an empty spot inside a frame to open the folder as its own workspace. Sync skips hidden entries, `node_modules`, symlinks, and internal chat data. Codex chats appear in their working folders. Opening a chat loads its history from Codex. Use **Сохранить переписку в .md** to write a Markdown copy on request.

On Windows and macOS, the recycle action under **…** in the folder switcher asks for confirmation before moving the **actual directory and its contents**. Choose **Убрать из списка** to hide just the menu entry or **Закрыть папку** to leave the workspace.

### Configuration and older folders

The legacy `canvas-workspace/` folder stays out of **Мои папки** and keeps the `default` ID. Open it with **Открыть папку** or use the [previous board link](http://127.0.0.1:4322/?workspace=default) if it already contains `.codex-canvas.json`.

For older folders registered under `.projects/`, Orbiwise copies the previous layout into the folder on first reopen if the local layout is missing. It keeps the original copy and workspace ID.

| Variable | Purpose |
| --- | --- |
| `PORT` | Loopback port for a manually started server. The launcher expects 4322. |
| `CANVAS_VAULT_DIR` | Legacy folder path, defaulting to `canvas-workspace/` in this checkout. |
| `CANVAS_WORKSPACES_DIR` | Storage for created folders and registrations on a manually started server. Defaults to the legacy path with `-boards` appended. Keep the two roots separate and outside each other. |
| `CANVAS_CODEX_BIN` | Path to the Codex CLI when it is outside `PATH`. |
| `CANVAS_NODE_BIN` | Path to the Node.js executable for the Windows or macOS installer. |
| `ORBIWISE_APP_DIR` | Destination directory for the macOS installer. Defaults to `~/Applications`. |
| `CODEX_HOME` | Custom Codex home directory. |

For the macOS app, set `CANVAS_VAULT_DIR`, `CANVAS_NODE_BIN`, `CANVAS_CODEX_BIN`, or `CODEX_HOME` when running the installer to override saved launcher settings.
