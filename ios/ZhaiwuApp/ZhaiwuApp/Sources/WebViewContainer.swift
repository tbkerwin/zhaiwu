import SwiftUI
import WebKit
import WidgetKit

// 自定义 scheme handler：从 bundle 读文件，通过 app:// 提供给 WKWebView
// 绕开 iOS 真机 file:// sandbox 对子资源读取的限制
final class BundleURLSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let url = urlSchemeTask.request.url!
        // app://localhost/index-xxx.js -> 取最后一段作为 bundle 文件名
        let filename = (url.path as NSString).lastPathComponent
        if filename.isEmpty || filename == "/" {
            // 默认请求 index.html
            serveFile("index.html", url: url, task: urlSchemeTask)
            return
        }
        serveFile(filename, url: url, task: urlSchemeTask)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private func serveFile(_ filename: String, url: URL, task: WKURLSchemeTask) {
        let name = (filename as NSString).deletingPathExtension
        let ext = (filename as NSString).pathExtension
        guard let fileURL = Bundle.main.url(forResource: name, withExtension: ext.isEmpty ? nil : ext) else {
            print("[Zhaiwu] 404: \(filename)")
            task.didFailWithError(NSError(domain: "zhaiwu", code: 404))
            return
        }
        guard let data = try? Data(contentsOf: fileURL) else {
            task.didFailWithError(NSError(domain: "zhaiwu", code: -2))
            return
        }
        let mime = mimeFor(filename)
        let response = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: "utf-8")
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private func mimeFor(_ f: String) -> String {
        let lower = f.lowercased()
        if lower.hasSuffix(".js") { return "application/javascript" }
        if lower.hasSuffix(".mjs") { return "application/javascript" }
        if lower.hasSuffix(".css") { return "text/css" }
        if lower.hasSuffix(".html") { return "text/html" }
        if lower.hasSuffix(".svg") { return "image/svg+xml" }
        if lower.hasSuffix(".png") { return "image/png" }
        if lower.hasSuffix(".json") { return "application/json" }
        return "application/octet-stream"
    }
}

struct WebViewContainer: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true

        // 注册自定义 scheme handler
        let handler = BundleURLSchemeHandler()
        config.setURLSchemeHandler(handler, forURLScheme: "app")

        // console 日志桥接 + 原生 HTTP 桥（绕过 CORS：app:// 源跨域 fetch 被拦截，
        // 同步服务器的 http 请求改走 URLSession，无 CORS 且已开 ATS 例外）
        let consoleScript = WKUserScript(source: """
            console.log = (function(orig) {
                return function(...args) {
                    window.webkit.messageHandlers.console.postMessage(args.map(String).join(' '));
                    orig.apply(console, args);
                };
            })(console.log);
            console.error = (function(orig) {
                return function(...args) {
                    window.webkit.messageHandlers.console.postMessage('[ERROR] ' + args.map(String).join(' '));
                    orig.apply(console, args);
                };
            })(console.error);
            window.addEventListener('error', function(e) {
                window.webkit.messageHandlers.console.postMessage('[PAGE ERROR] ' + e.message + ' @ ' + e.filename + ':' + e.lineno);
            });
            window.__nativeHttpCallbacks = {};
            window.__nativeHttpDone = function(obj) {
                var cb = window.__nativeHttpCallbacks[obj.id];
                if (!cb) return;
                delete window.__nativeHttpCallbacks[obj.id];
                if (obj.error) { cb.reject(new Error(obj.error)); }
                else { cb.resolve({ status: obj.status, text: obj.text }); }
            };
            window.__nativeHttp = function(url, opts) {
                return new Promise(function(resolve, reject) {
                    var id = 'h' + Date.now() + Math.random().toString(36).slice(2);
                    window.__nativeHttpCallbacks[id] = { resolve: resolve, reject: reject };
                    window.webkit.messageHandlers.http.postMessage({
                        id: id, url: url,
                        method: (opts && opts.method) || 'GET',
                        headers: (opts && opts.headers) || {},
                        body: (opts && opts.body) || null
                    });
                });
            };
            window.updateWidget = function(summaryJson) {
                window.webkit.messageHandlers.widget.postMessage(summaryJson);
            };
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(consoleScript)
        config.userContentController.add(context.coordinator, name: "console")
        config.userContentController.add(context.coordinator, name: "http")
        config.userContentController.add(context.coordinator, name: "widget")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator

        // 用自定义 scheme 加载，绕开 file:// sandbox
        if Bundle.main.path(forResource: "index", ofType: "html") != nil {
            let url = URL(string: "app://localhost/index.html")!
            webView.load(URLRequest(url: url))
            print("[Zhaiwu] loading app://localhost/index.html")
        } else {
            print("[Zhaiwu] index.html NOT FOUND in bundle")
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            if message.name == "console" {
                print("[Zhaiwu JS] \(message.body)")
            } else if message.name == "http" {
                handleNativeHttp(message)
            } else if message.name == "widget" {
                handleWidgetSummary(message)
            }
        }

        // 小组件数据：JS 推来的汇总 JSON 写入 App Group 共享存储，并刷新时间线
        private func handleWidgetSummary(_ message: WKScriptMessage) {
            guard let json = message.body as? String else { return }
            if let defaults = UserDefaults(suiteName: "group.com.tbkerwin.zhaiwu") {
                defaults.set(json, forKey: "widget_summary")
            }
            WidgetCenter.shared.reloadAllTimelines()
            print("[Zhaiwu] widget summary updated")
        }

        // 原生 HTTP：JS 发 {id, url, method, headers, body}，用 URLSession 请求后回调
        private func handleNativeHttp(_ message: WKScriptMessage) {
            guard let webView = message.webView,
                  let body = message.body as? [String: Any],
                  let id = body["id"] as? String,
                  let urlStr = body["url"] as? String,
                  let url = URL(string: urlStr) else { return }

            var req = URLRequest(url: url)
            req.httpMethod = (body["method"] as? String) ?? "GET"
            if let headers = body["headers"] as? [String: String] {
                for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
            }
            if let b = body["body"] as? String {
                req.httpBody = b.data(using: .utf8)
            }
            req.timeoutInterval = 30

            let task = URLSession.shared.dataTask(with: req) { data, resp, error in
                DispatchQueue.main.async {
                    var payload: [String: Any] = ["id": id]
                    if let error = error {
                        payload["error"] = error.localizedDescription
                    } else {
                        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                        payload["status"] = status
                        payload["text"] = String(data: data ?? Data(), encoding: .utf8) ?? ""
                    }
                    guard let json = try? JSONSerialization.data(withJSONObject: payload),
                          let jsonStr = String(data: json, encoding: .utf8) else { return }
                    webView.evaluateJavaScript("window.__nativeHttpDone && window.__nativeHttpDone(\(jsonStr));", completionHandler: nil)
                }
            }
            task.resume()
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            print("[Zhaiwu] navigation failed: \(error.localizedDescription)")
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            print("[Zhaiwu] didFinish load")
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            print("[Zhaiwu] provisional navigation failed: \(error.localizedDescription)")
        }
    }
}
