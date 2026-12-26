import AppKit
import Foundation
import WebKit

private let serverURL = URL(string: "http://127.0.0.1:4321/")!
private let serviceLabel = "local.codex-canvas.server"

private struct LauncherError: LocalizedError {
    let errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}

private struct Workspace {
    let project: URL
    let vault: URL

    init() throws {
        guard let projectPath = Bundle.main.object(forInfoDictionaryKey: "CanvasProjectPath") as? String else {
            throw LauncherError("Переустанови запускатель из папки проекта Orbis.")
        }
        let project = URL(fileURLWithPath: projectPath, isDirectory: true)
        let vaultPath = Bundle.main.object(forInfoDictionaryKey: "CanvasVaultPath") as? String
        self.project = project
        self.vault = (vaultPath.map { URL(fileURLWithPath: $0, isDirectory: true, relativeTo: project) }
            ?? project.appendingPathComponent("canvas-workspace", isDirectory: true)).standardizedFileURL
        let fileManager = FileManager.default
        guard fileManager.isReadableFile(atPath: project.appendingPathComponent("server/index.js").path) else {
            throw LauncherError("Папка проекта недоступна: \(project.path)")
        }
        guard fileManager.isReadableFile(atPath: project.appendingPathComponent("dist/index.html").path) else {
            throw LauncherError("В папке проекта отсутствует собранный канвас. Собери его командой pnpm build.")
        }
    }

    var canonicalVaultPath: String { vault.resolvingSymlinksInPath().standardizedFileURL.path }
}

private enum ServerState {
    case offline
    case ready
    case occupied
}

private func request(_ path: String, method: String = "GET") async throws -> (Data, Int) {
    var request = URLRequest(url: serverURL.appendingPathComponent(path), timeoutInterval: 0.8)
    request.httpMethod = method
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let (data, response) = try await URLSession.shared.data(for: request)
    guard let response = response as? HTTPURLResponse else {
        throw LauncherError("Канвас не ответил по HTTP.")
    }
    return (data, response.statusCode)
}

private func probeServer(_ workspace: Workspace) async -> ServerState {
    do {
        let (health, status) = try await request("api/health")
        if status == 200,
           let payload = try? JSONSerialization.jsonObject(with: health) as? [String: String],
           payload["app"] == "codex-canvas",
           payload["root"] == workspace.canonicalVaultPath {
            let (_, pageStatus) = try await request("", method: "HEAD")
            return pageStatus == 200 ? .ready : .occupied
        }

        // Reuse a matching server started manually with a build from before /api/health.
        if status == 404 {
            let (board, boardStatus) = try await request("api/board")
            if boardStatus == 200,
               let payload = try? JSONSerialization.jsonObject(with: board) as? [String: Any],
               payload["root"] as? String == workspace.canonicalVaultPath,
               payload["nodes"] is [Any], payload["edges"] is [Any],
               let (_, pageStatus) = try? await request("", method: "HEAD"), pageStatus == 200 {
                return .ready
            }
        }
        return .occupied
    } catch let error as URLError where error.code == .cannotConnectToHost || error.code == .networkConnectionLost {
        return .offline
    } catch {
        return .occupied
    }
}

private func runtime(_ name: String, from app: URL, relativePath: String, override key: String) throws -> String {
    let fileManager = FileManager.default
    let custom = Bundle.main.object(forInfoDictionaryKey: key) as? String
    if let custom, fileManager.isExecutableFile(atPath: custom) { return custom }
    let builtIn = app.appendingPathComponent(relativePath).path
    let candidates = [builtIn, "/opt/homebrew/bin/\(name)", "/usr/local/bin/\(name)", "/usr/bin/\(name)"]
    if let found = candidates.compactMap({ $0 }).first(where: { fileManager.isExecutableFile(atPath: $0) }) {
        return found
    }
    throw LauncherError("Не удалось найти \(name). Установи приложение ChatGPT с Codex или укажи путь при установке запускателя.")
}

private func launchctl(_ arguments: [String]) throws -> Int32 {
    let command = Process()
    command.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    command.arguments = arguments
    command.standardOutput = FileHandle.nullDevice
    command.standardError = FileHandle.nullDevice
    try command.run()
    command.waitUntilExit()
    return command.terminationStatus
}

private func startServer(_ workspace: Workspace) throws -> URL {
    let fm = FileManager.default
    let bundledApp = URL(fileURLWithPath: "/Applications/ChatGPT.app", isDirectory: true)
    let app = fm.fileExists(atPath: bundledApp.path)
        ? bundledApp
        : fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications/ChatGPT.app", isDirectory: true)
    let node = try runtime("node", from: app, relativePath: "Contents/Resources/node", override: "CanvasNodePath")
    let codex = try runtime("codex", from: app, relativePath: "Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex", override: "CanvasCodexPath")
    // Keep existing service metadata and logs in place across the Orbis rename.
    let support = fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Codex Canvas", isDirectory: true)
    let logs = fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Codex Canvas", isDirectory: true)
    try fm.createDirectory(at: support, withIntermediateDirectories: true)
    try fm.createDirectory(at: logs, withIntermediateDirectories: true)
    let log = logs.appendingPathComponent("server.log")
    let plist = support.appendingPathComponent("server.plist")
    let domain = "gui/\(getuid())"
    let service = "\(domain)/\(serviceLabel)"
    let path = [
        URL(fileURLWithPath: node).deletingLastPathComponent().path,
        URL(fileURLWithPath: codex).deletingLastPathComponent().path,
        "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin",
    ].joined(separator: ":")
    var environment = [
        "PORT": "4321", "CANVAS_VAULT_DIR": workspace.vault.path,
        "CANVAS_CODEX_BIN": codex, "PATH": path,
    ]
    if let codexHome = Bundle.main.object(forInfoDictionaryKey: "CanvasCodexHome") as? String {
        environment["CODEX_HOME"] = codexHome
    }
    let job: [String: Any] = [
        "Label": serviceLabel,
        "ProgramArguments": [node, workspace.project.appendingPathComponent("server/index.js").path],
        "WorkingDirectory": workspace.project.path,
        "EnvironmentVariables": environment,
        "RunAtLoad": false,
        "StandardOutPath": log.path,
        "StandardErrorPath": log.path,
    ]
    let installed = try launchctl(["print", service]) == 0
    let jobData = try PropertyListSerialization.data(fromPropertyList: job, format: .xml, options: 0)
    if installed {
        let previousData = try? Data(contentsOf: plist)
        // The server was unreachable before setup. A reinstalled launcher may have a new workspace.
        if previousData != jobData {
            guard try launchctl(["bootout", service]) == 0 else {
                throw LauncherError("Не удалось обновить настройки службы Orbis.")
            }
        }
    }
    if !installed || (try? Data(contentsOf: plist)) != jobData {
        try jobData.write(to: plist, options: .atomic)
        let bootstrap = try launchctl(["bootstrap", domain, plist.path])
        guard try bootstrap == 0 || launchctl(["print", service]) == 0 else {
            throw LauncherError("macOS не смогла подключить службу Orbis. Журнал: \(log.path)")
        }
    }
    guard try launchctl(["kickstart", service]) == 0 else {
        throw LauncherError("macOS не смогла запустить сервер. Журнал: \(log.path)")
    }
    return log
}

private func readyServer() async throws -> (url: URL, started: Bool) {
    let workspace = try Workspace()
    switch await probeServer(workspace) {
    case .ready: return (serverURL, false)
    case .occupied: throw LauncherError("Адрес 127.0.0.1:4321 занят другим сервером или другой доской.")
    case .offline: break
    }

    let log = try startServer(workspace)
    for _ in 0..<32 {
        switch await probeServer(workspace) {
        case .ready: return (serverURL, true)
        case .occupied: throw LauncherError("Адрес 127.0.0.1:4321 занят другим сервером или другой доской.")
        case .offline:
            try await Task.sleep(nanoseconds: 250_000_000)
        }
    }
    throw LauncherError("Сервер не ответил. Журнал: \(log.path)")
}

@main
@MainActor
final class CanvasLauncher: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuItemValidation, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private struct Download {
        let destination: URL
        let temporary: URL
        let replacesExistingFile: Bool
    }

    private var canvasWindow: NSWindow?
    private var canvasView: WKWebView?
    private var themeObservation: NSKeyValueObservation?
    private var loadTask: Task<Void, Never>?
    private var previews: [NSWindow] = []
    private var downloads: [WKDownload: Download] = [:]
    private let canvasBackground = NSColor(srgbRed: 12 / 255, green: 16 / 255, blue: 13 / 255, alpha: 1)

    static func main() {
        let app = NSApplication.shared
        let launcher = CanvasLauncher()
        app.delegate = launcher
        app.setActivationPolicy(.regular)
        launcher.setUpMenus(app)
        withExtendedLifetime(launcher) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        openCanvas()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        openCanvas()
        return false
    }

    private func setUpMenus(_ app: NSApplication) {
        let main = NSMenu()
        func addMenu(_ title: String) -> NSMenu {
            let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            item.submenu = menu
            main.addItem(item)
            return menu
        }

        addMenu("Orbis").addItem(withTitle: "Завершить Orbis",
            action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = addMenu("Правка")
        edit.addItem(withTitle: "Отменить", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Повторить", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Скопировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        let paste = edit.addItem(withTitle: "Вставить", action: #selector(pasteFromMenu(_:)), keyEquivalent: "v")
        paste.target = self
        let controlPaste = edit.addItem(withTitle: "Вставить (Ctrl+V)", action: #selector(pasteFromMenu(_:)), keyEquivalent: "v")
        controlPaste.target = self
        controlPaste.keyEquivalentModifierMask = [.control]
        edit.addItem(withTitle: "Выбрать всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let tabs = addMenu("Вкладки")
        func tabCommand(_ title: String, _ key: String, _ code: String, shifted: String? = nil) {
            let item = tabs.addItem(withTitle: title, action: #selector(tabFromMenu(_:)), keyEquivalent: key)
            item.target = self
            item.keyEquivalentModifierMask = shifted == nil ? [.command] : [.command, .shift]
            item.representedObject = ["key": shifted ?? key, "code": code, "shiftKey": shifted != nil] as [String: Any]
        }
        tabCommand("Новая вкладка", "t", "KeyT")
        tabCommand("Закрыть вкладку", "w", "KeyW")
        tabCommand("Открыть закрытую вкладку", "t", "KeyT", shifted: "T")
        tabs.addItem(.separator())
        tabCommand("Предыдущая вкладка", "[", "BracketLeft", shifted: "{")
        tabCommand("Следующая вкладка", "]", "BracketRight", shifted: "}")
        let view = addMenu("Вид")
        view.addItem(withTitle: "Обновить", action: #selector(reloadCanvas), keyEquivalent: "r").target = self
        let fullscreen = view.addItem(withTitle: "Полноэкранный режим", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullscreen.keyEquivalentModifierMask = [.command, .control]
        let window = addMenu("Окно")
        window.addItem(withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "")
        window.addItem(withTitle: "Свернуть окно", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        app.windowsMenu = window
        app.mainMenu = main
    }

    private var activeCanvas: WKWebView? {
        guard let window = canvasWindow, NSApp.keyWindow === window,
              let webView = canvasView, window.contentView === webView,
              let url = webView.url, isCanvasURL(url), url.path == "/",
              URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(where: {
                  $0.name == "workspace" && $0.value?.isEmpty == false
              }) == true else { return nil }
        return webView
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        guard item.action == #selector(tabFromMenu(_:)) else { return true }
        if activeCanvas != nil { return true }
        guard let preview = NSApp.keyWindow, previews.contains(preview),
              let options = item.representedObject as? [String: Any] else { return false }
        return options["code"] as? String == "KeyW"
    }

    @objc private func tabFromMenu(_ item: NSMenuItem) {
        guard let options = item.representedObject as? [String: Any] else { return }
        if let preview = NSApp.keyWindow, previews.contains(preview), options["code"] as? String == "KeyW" {
            preview.performClose(item)
            return
        }
        // Let the workspace handle the permanent canvas tab and unsaved Markdown.
        activeCanvas?.callAsyncJavaScript("""
            (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', {
                ...options, metaKey: true, bubbles: true, cancelable: true
            }));
            """, arguments: ["options": options], in: nil, in: .page, completionHandler: nil)
    }

    private func makeWebView(configuration: WKWebViewConfiguration? = nil) -> WKWebView {
        let webView = WKWebView(frame: .zero, configuration: configuration ?? WKWebViewConfiguration())
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.underPageBackgroundColor = canvasBackground
        webView.allowsMagnification = false
        return webView
    }

    private func makeWindow(title: String, size: NSSize) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = title
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = canvasBackground
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        return window
    }

    private func openCanvas() {
        if canvasWindow == nil {
            let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 900)
            let window = makeWindow(title: "Orbis",
                size: NSSize(width: min(1320, screen.width - 80), height: min(860, screen.height - 70)))
            window.minSize = NSSize(width: 460, height: 400)
            window.setFrameAutosaveName("CanvasWindow")
            canvasWindow = window
        }
        canvasWindow?.deminiaturize(nil)
        canvasWindow?.makeKeyAndOrderFront(nil)
        NSApplication.shared.activate(ignoringOtherApps: true)
        loadCanvas(reloadExistingPage: false)
    }

    @objc private func reloadCanvas() {
        if let preview = NSApplication.shared.keyWindow, previews.contains(preview),
           let webView = preview.contentView as? WKWebView {
            webView.reload()
            return
        }
        loadCanvas(reloadExistingPage: true)
    }

    @objc private func pasteFromMenu(_ sender: Any?) {
        guard let webView = canvasView, let window = canvasWindow,
              NSApp.keyWindow === window, isCanvasURL(webView.url),
              webView.url?.path == "/" else {
            NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: sender)
            return
        }
        Task {
            let imagePasteTarget = try? await webView.evaluateJavaScript("""
                document.querySelector('.canvas-panel[data-ready="true"]') !== null &&
                !document.querySelector('[aria-modal="true"]') &&
                !document.activeElement?.closest('input, textarea, select, [contenteditable="true"]')
                """) as? Bool
            guard imagePasteTarget == true, NSApp.keyWindow === window,
                  isCanvasURL(webView.url), webView.url?.path == "/",
                  let image = clipboardImage(from: .general) else {
                NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: sender)
                return
            }
            webView.callAsyncJavaScript("""
                const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
                const file = new File([bytes], name, { type });
                window.dispatchEvent(new CustomEvent('canvas-image-paste', { detail: file }));
                """, arguments: [
                    "data": image.data.base64EncodedString(), "name": image.name, "type": image.type,
                ], in: nil, in: .page, completionHandler: nil)
        }
    }

    private func clipboardImage(from pasteboard: NSPasteboard) -> (name: String, type: String, data: Data)? {
        let limit = 8 * 1024 * 1024
        let formats: [(NSPasteboard.PasteboardType, String, String)] = [
            (.png, "png", "png"),
            (.init("public.jpeg"), "jpg", "jpeg"),
            (.init("com.compuserve.gif"), "gif", "gif"),
            (.init("org.webmproject.webp"), "webp", "webp"),
            (.init("public.avif"), "avif", "avif"),
        ]
        for (format, suffix, mime) in formats {
            if let data = pasteboard.data(forType: format), data.count <= limit {
                return ("Изображение.\(suffix)", "image/\(mime)", data)
            }
        }
        if let tiff = pasteboard.data(forType: .tiff), let image = NSBitmapImageRep(data: tiff),
           let png = image.representation(using: .png, properties: [:]), png.count <= limit {
            return ("Изображение.png", "image/png", png)
        }
        return nil
    }

    private func loadCanvas(reloadExistingPage: Bool) {
        guard loadTask == nil, let canvasWindow else { return }
        if canvasView?.url == nil { setStatus("Открываю Orbis…", in: canvasWindow) }
        loadTask = Task {
            defer { loadTask = nil }
            do {
                let server = try await readyServer()
                let webView = canvasView ?? makeWebView()
                let needsReattach = canvasWindow.contentView !== webView
                canvasView = webView
                if needsReattach {
                    canvasWindow.contentView = webView
                    themeObservation = webView.observe(\.themeColor, options: [.initial, .new]) { view, _ in
                        Task { @MainActor in
                            guard let color = view.themeColor?.usingColorSpace(.sRGB),
                                  let window = view.window else { return }
                            window.appearance = NSAppearance(named: color.brightnessComponent > 0.65 ? .aqua : .darkAqua)
                            window.titlebarAppearsTransparent = true
                            window.backgroundColor = color
                            view.underPageBackgroundColor = color
                        }
                    }
                }
                if webView.url == nil {
                    webView.load(URLRequest(url: server.url, cachePolicy: .reloadIgnoringLocalCacheData))
                } else if reloadExistingPage || server.started || needsReattach {
                    webView.reloadFromOrigin()
                }
            } catch {
                setStatus(error.localizedDescription, in: canvasWindow, retry: true)
            }
        }
    }

    private func setStatus(_ text: String, in window: NSWindow, retry: Bool = false) {
        let view = NSView()
        let message = NSTextField(wrappingLabelWithString: text)
        message.alignment = .center
        message.preferredMaxLayoutWidth = 480
        message.textColor = .secondaryLabelColor
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 14
        if !retry {
            let spinner = NSProgressIndicator()
            spinner.style = .spinning
            spinner.controlSize = .regular
            spinner.isIndeterminate = true
            spinner.startAnimation(nil)
            stack.addArrangedSubview(spinner)
        }
        stack.addArrangedSubview(message)
        if retry {
            stack.addArrangedSubview(NSButton(title: "Повторить", target: self, action: #selector(reloadCanvas)))
        }
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
            message.widthAnchor.constraint(lessThanOrEqualToConstant: 540),
        ])
        window.contentView = view
    }

    private func isCanvasURL(_ url: URL?) -> Bool {
        url?.scheme == serverURL.scheme && url?.host == serverURL.host && url?.port == serverURL.port
    }

    private func openExternalLink(_ action: WKNavigationAction) {
        guard action.navigationType == .linkActivated,
              let url = action.request.url, let scheme = url.scheme?.lowercased(),
              ["https", "http", "mailto", "codex"].contains(scheme) else { return }
        NSWorkspace.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame == nil {
            decisionHandler(.allow)
        } else if !isCanvasURL(action.request.url) {
            decisionHandler(.cancel)
            openExternalLink(action)
        } else {
            decisionHandler(action.shouldPerformDownload ? .download : .allow)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigation: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard isCanvasURL(navigation.response.url) else {
            decisionHandler(.cancel)
            return
        }
        let http = navigation.response as? HTTPURLResponse
        let attachment = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        decisionHandler(attachment || !navigation.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard action.navigationType == .linkActivated, let url = action.request.url else { return nil }
        if isCanvasURL(url) {
            let preview = makeWindow(title: "Просмотр · Orbis", size: NSSize(width: 880, height: 660))
            let previewView = makeWebView(configuration: configuration)
            preview.contentView = previewView
            previews.append(preview)
            preview.makeKeyAndOrderFront(nil)
            return previewView
        }
        openExternalLink(action)
        return nil
    }

    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSWindow, window !== canvasWindow else { return }
        previews.removeAll { $0 === window }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, isCanvasURL(frame.request.url), let window = webView.window else {
            completionHandler(nil)
            return
        }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { answer in
            completionHandler(answer == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        guard isCanvasURL(response.url), let window = NSApplication.shared.keyWindow ?? canvasWindow else {
            completionHandler(nil)
            return
        }
        let panel = NSSavePanel()
        panel.canCreateDirectories = true
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let destination = panel.url else {
                completionHandler(nil)
                return
            }
            let temporary = destination.deletingLastPathComponent().appendingPathComponent(".codex-canvas-\(UUID().uuidString).download")
            self.downloads[download] = Download(destination: destination, temporary: temporary,
                replacesExistingFile: FileManager.default.fileExists(atPath: destination.path))
            completionHandler(temporary)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let target = downloads.removeValue(forKey: download) else { return }
        do {
            if target.replacesExistingFile {
                _ = try FileManager.default.replaceItemAt(target.destination, withItemAt: target.temporary)
            } else {
                try FileManager.default.moveItem(at: target.temporary, to: target.destination)
            }
        } catch {
            try? FileManager.default.removeItem(at: target.temporary)
            showDownloadError(error)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: any Error, resumeData: Data?) {
        guard let target = downloads.removeValue(forKey: download) else { return }
        try? FileManager.default.removeItem(at: target.temporary)
        showDownloadError(error)
    }

    private func showDownloadError(_ error: Error) {
        guard let window = NSApplication.shared.keyWindow ?? canvasWindow else { return }
        let alert = NSAlert(error: error)
        alert.messageText = "Не удалось сохранить файл"
        alert.beginSheetModal(for: window)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        showNavigationError(error, in: webView)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        showNavigationError(error, in: webView)
    }

    private func showNavigationError(_ error: Error, in webView: WKWebView) {
        let failure = error as NSError
        let cancelled = failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled
        // WebKit can interrupt a page load when the navigation becomes a download.
        let policyChanged = failure.domain == "WebKitErrorDomain" && failure.code == 102
        guard let window = webView.window, !cancelled, !policyChanged else { return }
        setStatus(error.localizedDescription, in: window, retry: window === canvasWindow)
    }
}
