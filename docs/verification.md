# Verification

Use Node.js 24+ and pnpm. Run these checks in a disposable copy if a running launcher serves this checkout. The server reads `dist/` on each request. The following commands copy the application and test inputs, leaving local workspaces and the original build in place.

```sh
scratch=$(mktemp -d)
mkdir "$scratch/app"
cp -R index.html package.json pnpm-lock.yaml pnpm-workspace.yaml vite.config.js public src server tests scripts "$scratch/app/"
cd "$scratch/app"
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

## Server

Start the copied server with separate storage roots, an unused loopback port and no live CLI.

```sh
PORT=0 CANVAS_VAULT_DIR="$scratch/legacy" CANVAS_WORKSPACES_DIR="$scratch/storage" \
  CODEX_HOME="$scratch/codex" CANVAS_CODEX_BIN="$scratch/no-cli" pnpm start
```

In another terminal, set `base` to the URL printed at startup. Query the routes in order.

```sh
curl -fsS "$base/api/health"
curl -fsS "$base/api/workspaces"
curl -fsS "$base/api/board"
curl -fsS "$base/api/workspaces"
```

Health and listing should leave the roots untouched. The explicit legacy board request initializes only the temporary legacy folder. The folder list then includes its `default` ID. Stop this test server with Ctrl+C.

## Chat forks

Run the focused checks from the disposable copy. The HTTP test starts its own loopback server and a simulated Codex CLI. It needs no sign-in.

```sh
node --test tests/chat-fork-api.test.js tests/chat-fork-board.test.js \
  tests/codex-fork.test.js tests/folder-layout.test.js tests/workspace-tabs.test.js
```

The checks cover opening a chat with deferred history, copying its attachments and incoming links, and continuing only the new thread. They also cover a concurrent folder refresh, a busy chat, rollback after a failed write, and restoring split panes and pinned tabs.

To check the interface without a live CLI, start the temporary server above and open its `/?workspace=default` page in a fresh browser profile.

1. Create an empty chat card and select **Разветвить чат** in its header. Look for a second card in the same folder, clear of the original.
2. Open the original in a tab, type a draft and select **Разветвить**. Check that the copy opens beside it with an empty composer. The original should still contain the draft.
3. Fork the copy from the second pane. Check that the new tab opens in the first pane and the earlier tab is still available. Reload the page and check that both panes return.

## Browser

Run these commands from the disposable copy in the first terminal. The scripts use an installed Chrome and intercept page requests, including all API traffic. They also work with a separate build directory supplied as the first argument.

```sh
mkdir "$scratch/tools"
echo '{"private":true}' > "$scratch/tools/package.json"
pnpm --dir "$scratch/tools" add playwright-core --ignore-scripts
export NODE_PATH="$scratch/tools/node_modules"
node scripts/check-tables.mjs dist "$scratch/table.png"
node scripts/bench-canvas.mjs dist
```

The table check uses 50 rows and five columns. It verifies column alignment, nested formatting, empty cells, literal pipes, navigation in a narrow pane, raw Markdown, insertion, undo, redo, autosave and reload. It also checks that a plain click edits a link and a modified click opens a linked note or a separate web tab. The script intercepts the external URL locally. The second argument is an optional screenshot path.

For a separate WebKit check, install the Playwright browser in the scratch directory.

```sh
export PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers"
"$scratch/tools/node_modules/.bin/playwright-core" install webkit
BROWSER=webkit node scripts/check-tables.mjs dist
```

## Performance

Keep the same scripts, dependencies, machine and browser for both builds. Repeat the runs in alternating order. Review the assertions as well as the medians. To measure a cold Markdown index, start a new process for each first scan.

| Command | Workload and measurement |
| --- | --- |
| `node scripts/bench-sync.mjs` | First discovery and unchanged refresh of 3,000 files, 600 chat records and 10 folders |
| `node scripts/bench-markdown.mjs` | First scan, repeat scan and one edit across 1,000 notes with 2,000 links. Also measures 20 completion queries and preview title extraction. |
| `node scripts/bench-context.mjs` | Compares full and selective snapshots within one build. Checks that the link index and six linked sources match across 80 chats of 100 messages and 150 notes. |
| `node scripts/bench-graph.mjs` | Edge routing at fixed positions for 2,000 cards and 2,990 connections, with zero, one or 100 folders |
| `node scripts/bench-canvas.mjs dist` | Chrome JavaScript execution time for startup and typing ten characters beside 600 notes and an 80-message chat. Also checks panning, zooming and image recovery on focus. |

These measurements exclude real Codex response times. Browser script duration excludes time spent waiting for input, network and painting. Graph routing excludes layout and drawing.

### Reference measurements

These are local medians in milliseconds on an Apple M5 Max with Node.js 24.24.0 and Chrome 159. The two copies used the same fixtures, scripts and lockfile. To reproduce the baseline, extract commit `3e1006c` into a fresh directory with `git archive`, copy the current `scripts/` into it, and repeat the build and benchmark commands there. Run the new table check on the updated build only.

| Operation | Baseline | Updated | Runs |
| --- | ---: | ---: | ---: |
| Canvas startup, JavaScript | 150 | 91 | 5 |
| Typing in the chat tab, JavaScript | 242 | 9 | 5 |
| First folder sync | 31.77 | 14.21 | 9 |
| Unchanged folder sync | 11.13 | 9.17 | 9 |
| Routing without folders | 286.01 | 51.09 | 7 |
| Routing with one folder | 504.50 | 107.99 | 7 |
| Routing with 100 folders | 119.85 | 49.16 | 7 |
| First Markdown scan | 239.37 | 243.70 | 5 processes |
| Repeat Markdown scan | 204.18 | 26.93 | 7 |
| Scan after one file changed | 206.12 | 27.38 | 7 |
| Twenty note completion requests | 42.33 | 1.07 | 9 |

The editor and chat now reuse unchanged cards and messages. The graph checks fewer possible obstacles for each segment. The first Markdown scan took about 1.8% longer in this sample. It computes a content digest and retains a bounded set of headings and references for the next scan. Each scan still checks file paths, reads the current bytes and resolves links again, including after a rename.

In a separate comparison within the updated build, collecting six connected sources took 6.75 ms with a full board snapshot and 0.43 ms with a selective one. The script verified identical results on every run. The public board response still includes loaded messages.
