import AppKit
import WebKit
import UniformTypeIdentifiers

private let home = URL(string: "http://127.0.0.1:8743/")!
private let title = "织否 · Why Knot?"

private func isWorkspace(_ url: URL?) -> Bool {
    guard let url = url else { return false }
    return url.scheme == home.scheme && url.host == home.host && url.port == home.port
        && url.user == nil && url.password == nil
}

// A port already in use must never lead the web view to an unrelated page.
private final class ServiceProbe: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    enum Result { case ready, offline, occupied }
    func check() async -> Result {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = 2
        config.httpShouldSetCookies = false
        config.connectionProxyDictionary = [:]
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(from: home)
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  isWorkspace(response.url),
                  let html = String(data: data, encoding: .utf8),
                  html.contains("<title>\(title)</title>") else { return .occupied }
            return .ready
        } catch { return .offline }
    }
}

private struct Export {
    let temporary: URL
    let name: String
    let type: UTType
    func discard() { try? FileManager.default.removeItem(at: temporary) }
}

@MainActor
private final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1220, height: 840),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)
    private let web: WKWebView = {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "WhyKnotDesktop/1"
        return WKWebView(frame: .zero, configuration: config)
    }()
    private let status = NSTextField(labelWithString: "正在连接本机工作台…")
    private let probe = ServiceProbe()
    private var service: Process?
    private var loading = false
    private var exports: [ObjectIdentifier: Export] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenus()
        window.title = title
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 640, height: 520)
        window.center()
        window.setFrameAutosaveName("WhyKnotWorkspace")
        window.backgroundColor = .white
        let content = window.contentView!
        web.navigationDelegate = self
        web.uiDelegate = self
        web.frame = content.bounds
        web.autoresizingMask = [.width, .height]
        content.addSubview(web)
        status.translatesAutoresizingMaskIntoConstraints = false
        status.textColor = .secondaryLabelColor
        content.addSubview(status)
        NSLayoutConstraint.activate([
            status.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: content.centerYAnchor)
        ])
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        reconnect()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        // Do not shut down a server started by a browser or another process.
        if let child = service, child.isRunning { child.terminate() }
        exports.values.forEach { $0.discard() }
    }

    private func installMenus() {
        let bar = NSMenu()
        func submenu(_ name: String) -> NSMenu {
            let item = bar.addItem(withTitle: name, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: name)
            item.submenu = menu
            return menu
        }
        func add(_ menu: NSMenu, _ label: String, _ selector: Selector, _ key: String = "",
                 _ modifiers: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) {
            let item = menu.addItem(withTitle: label, action: selector, keyEquivalent: key)
            item.keyEquivalentModifierMask = modifiers
            item.target = target
        }
        let app = submenu("织否")
        add(app, "关于织否", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        app.addItem(.separator())
        add(app, "隐藏织否", #selector(NSApplication.hide(_:)), "h")
        add(app, "隐藏其他", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option])
        add(app, "全部显示", #selector(NSApplication.unhideAllApplications(_:)))
        app.addItem(.separator())
        add(app, "退出织否", #selector(NSApplication.terminate(_:)), "q")
        let edit = submenu("编辑")
        add(edit, "撤销", Selector(("undo:")), "z")
        add(edit, "重做", Selector(("redo:")), "z", [.command, .shift])
        edit.addItem(.separator())
        add(edit, "剪切", #selector(NSText.cut(_:)), "x")
        add(edit, "拷贝", #selector(NSText.copy(_:)), "c")
        add(edit, "粘贴", #selector(NSText.paste(_:)), "v")
        add(edit, "全选", #selector(NSResponder.selectAll(_:)), "a")
        let view = submenu("显示")
        add(view, "放大", #selector(enlarge), "=" , target: self)
        add(view, "缩小", #selector(shrink), "-", target: self)
        add(view, "实际大小", #selector(resetZoom), "0", target: self)
        view.addItem(.separator())
        add(view, "重新连接并载入", #selector(reconnect), "r", target: self)
        add(view, "切换全屏", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])
        let windows = submenu("窗口")
        add(windows, "最小化", #selector(NSWindow.performMiniaturize(_:)), "m")
        add(windows, "缩放", #selector(NSWindow.performZoom(_:)))
        add(windows, "关闭窗口", #selector(NSWindow.performClose(_:)), "w")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = bar
    }

    @objc private func enlarge() { web.pageZoom = min(2, web.pageZoom + 0.1) }
    @objc private func shrink() { web.pageZoom = max(0.7, web.pageZoom - 0.1) }
    @objc private func resetZoom() { web.pageZoom = 1 }

    private func message(_ heading: String, _ detail: String, retry: Bool = false) {
        let alert = NSAlert()
        alert.messageText = heading
        alert.informativeText = detail
        if retry { alert.addButton(withTitle: "重试") }
        alert.addButton(withTitle: retry ? "稍后再试" : "好")
        alert.beginSheetModal(for: window) { [weak self] response in
            if retry && response == .alertFirstButtonReturn { self?.reconnect() }
        }
    }

    private func launchServer() throws {
        let bin = ["/opt/homebrew/bin/node", "/usr/local/bin/node",
                   "/Applications/ChatGPT.app/Contents/Resources/node",
                   NSHomeDirectory() + "/Applications/ChatGPT.app/Contents/Resources/node"]
        let fm = FileManager.default
        guard let node = bin.first(where: { fm.isExecutableFile(atPath: $0) }),
              let resources = Bundle.main.resourceURL else {
            throw NSError(domain: "WhyKnot", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "未找到 Node.js。请安装 ChatGPT 桌面版或 Node.js 24 后重试。"
            ])
        }
        let server = resources.appendingPathComponent("workspace/serve.mjs")
        let child = Process()
        child.executableURL = URL(fileURLWithPath: node)
        child.currentDirectoryURL = server.deletingLastPathComponent()
        child.arguments = [server.path]
        try child.run()
        service = child
    }

    @objc private func reconnect() {
        guard !loading else { return }
        loading = true
        status.stringValue = "正在连接本机工作台…"
        status.isHidden = false
        Task {
            defer { loading = false }
            var result = await probe.check()
            if result == .offline {
                if service?.isRunning != true {
                    do { try launchServer() }
                    catch {
                        fail(error.localizedDescription)
                        return
                    }
                }
                for _ in 0..<35 {
                    try? await Task.sleep(nanoseconds: 160_000_000)
                    result = await probe.check()
                    if result != .offline || service?.isRunning == false { break }
                }
            }
            switch result {
            case .ready:
                web.load(URLRequest(url: home, cachePolicy: .reloadIgnoringLocalCacheData))
            case .occupied:
                fail("本机端口 8743 被其他应用占用。请释放端口后重试。")
            case .offline:
                fail("未能连接本机端口 8743。请确认 Node.js 版本可用，然后重试。")
            }
        }
    }

    private func fail(_ detail: String) {
        status.stringValue = "按 ⌘ R 重新连接"
        status.isHidden = false
        message("无法打开织否", detail, retry: true)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        status.isHidden = true
        window.makeFirstResponder(webView)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail(error.localizedDescription) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reconnect() }

    private func openExternalLink(_ action: WKNavigationAction, from webView: WKWebView) {
        guard action.navigationType == .linkActivated, isWorkspace(webView.url),
              let url = action.request.url, url.user == nil, url.password == nil,
              url.scheme == "https" || url.scheme == "http" else { return }
        NSWorkspace.shared.open(url)
    }

    // WebKit can route target="_blank" links through the new-window delegate.
    // Never create a second web view with access to the workspace.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil { openExternalLink(navigationAction, from: webView) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.absoluteString.hasPrefix("blob:" + home.absoluteString), isWorkspace(webView.url) {
            decisionHandler(.download)
            return
        }
        if isWorkspace(url), action.targetFrame != nil {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        // Ordinary external links leave the app. The local server launches
        // OAuth in the system browser and binds the result to this web view.
        if action.navigationType == .linkActivated {
            openExternalLink(action, from: webView)
        } else if url.scheme == "https" && url.host == "auth.openai.com" {
            message("请使用默认浏览器登录", "请返回工作台重新登录，在系统浏览器中完成授权。")
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, isWorkspace(webView.url) else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.allowedContentTypes = parameters.allowsMultipleSelection ? [.data] : [.json]
        panel.beginSheetModal(for: window) { answer in completionHandler(answer == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        // WebKit asks for a file that does not exist. Stage the blob locally,
        // then use a normal Save panel with overwrite confirmation.
        let isJSON = suggestedFilename.lowercased().hasSuffix(".json") || response.mimeType == "application/json"
        let ext = isJSON ? "json" : "md"
        let filename = (suggestedFilename as NSString).lastPathComponent
        let name = filename.lowercased().hasSuffix("." + ext) ? filename : "织否." + ext
        let type = UTType(filenameExtension: ext) ?? .plainText
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent("WhyKnot-" + UUID().uuidString).appendingPathExtension(ext)
        exports[ObjectIdentifier(download)] = Export(temporary: file, name: name, type: type)
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let entry = exports.removeValue(forKey: ObjectIdentifier(download)) else { return }
        defer { entry.discard() }
        do {
            let data = try Data(contentsOf: entry.temporary)
            let panel = NSSavePanel()
            panel.nameFieldStringValue = entry.name
            panel.allowedContentTypes = [entry.type]
            panel.canCreateDirectories = true
            panel.isExtensionHidden = false
            panel.beginSheetModal(for: window) { [weak self] response in
                guard response == .OK, let url = panel.url else { return }
                do { try data.write(to: url, options: .atomic) }
                catch { self?.message("未能保存文件", error.localizedDescription) }
            }
        } catch { message("未能读取导出内容", error.localizedDescription) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        exports.removeValue(forKey: ObjectIdentifier(download))?.discard()
        if (error as NSError).code != NSURLErrorCancelled { message("导出失败", error.localizedDescription) }
    }
}

@main struct WhyKnot {
    @MainActor static func main() {
        let app = NSApplication.shared
        let desktop = Desktop()
        app.setActivationPolicy(.regular)
        app.delegate = desktop
        withExtendedLifetime(desktop) { app.run() }
    }
}
