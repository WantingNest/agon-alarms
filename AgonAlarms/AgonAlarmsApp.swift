import SwiftUI
import WebKit

/// Agōn for iPhone: the full Agōn web app, plus real alarms (AlarmKit) that follow your routine.
@main
struct AgonApp: App {
    var body: some Scene {
        WindowGroup {
            AgonWebView()
                .ignoresSafeArea()
                .background(Color(red: 0.035, green: 0.04, blue: 0.06))
                .preferredColorScheme(.dark)
                .task { await AlarmService.shared.firstLaunch() }
        }
    }
}

let agonURL = URL(string: "https://wantingnest.github.io/agon-alarms/")!

struct AgonWebView: UIViewRepresentable {
    func makeCoordinator() -> Bridge { Bridge() }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()
        let ucc = cfg.userContentController
        ucc.add(context.coordinator, name: "agonAlarms")
        // tell the web app it's running inside the iPhone app with real alarms
        ucc.addUserScript(WKUserScript(source: "window.AgonNative = { alarms: true, version: 1 };",
                                       injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let web = WKWebView(frame: .zero, configuration: cfg)
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0.035, green: 0.04, blue: 0.06, alpha: 1)
        web.scrollView.backgroundColor = web.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never   // the page handles the notch itself
        web.allowsBackForwardNavigationGestures = false
        web.navigationDelegate = context.coordinator
        web.uiDelegate = context.coordinator
        context.coordinator.web = web
        web.load(URLRequest(url: agonURL))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Bridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        weak var web: WKWebView?

        /// From the page: { type: "set", rows: [[ms, label], …] }, { type: "allow" } or { type: "test" }.
        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            let rows = body["rows"] as? [[Any]]
            Task { @MainActor in
                let svc = AlarmService.shared
                if type == "set", let rows { await svc.apply(rows: rows) }
                if type == "allow" { await svc.authorize() }
                if type == "test" { await svc.test() }
                self.report()
            }
        }

        /// Send alarm status back to the page (shown in Profile).
        @MainActor func report() {
            let svc = AlarmService.shared
            let info: [String: Any] = [
                "allowed": svc.allowed, "count": svc.items.count,
                "voiced": svc.items.filter { $0.sound != nil }.count,
                "next": svc.items.first.map { $0.date.timeIntervalSince1970 * 1000 } ?? 0,
                "status": svc.status,
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: info), let json = String(data: data, encoding: .utf8) else { return }
            web?.evaluateJavaScript("window.AgonNative && window.AgonNative.onStatus && window.AgonNative.onStatus(\(json))")
        }

        func webView(_ web: WKWebView, didFinish nav: WKNavigation!) { Task { @MainActor in self.report() } }

        // links to other sites open in Safari; the sign-in pages stay inside
        func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.allow) }
            let s = url.scheme ?? ""
            if !["http", "https", "about", "blob", "data"].contains(s) { UIApplication.shared.open(url); return decisionHandler(.cancel) }
            let host = url.host ?? ""
            let ours = host == agonURL.host || host.contains("clerk") || host.contains("github.io")
            if action.navigationType == .linkActivated && !ours { UIApplication.shared.open(url); return decisionHandler(.cancel) }
            decisionHandler(.allow)
        }

        // target=_blank / window.open
        func webView(_ web: WKWebView, createWebViewWith cfg: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url { UIApplication.shared.open(url) }
            return nil
        }

        // alert / confirm from the page
        func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            Self.top()?.present(a, animated: true)
        }
        func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            Self.top()?.present(a, animated: true)
        }
        @MainActor static func top() -> UIViewController? {
            UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first
        }
    }
}
