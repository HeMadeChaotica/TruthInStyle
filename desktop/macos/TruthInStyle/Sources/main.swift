import Cocoa
import WebKit
import Speech
import LocalAuthentication
import Security
import Darwin

private let chaoticaURL = URL(string: "https://www.tellnolies.app/")!
private let bootstrapKeychainService = "app.chaotica.desktop.trusted-device-bootstrap"
private let bootstrapKeychainAccount = "owner"

private func installBootstrapTokenFromCommandLineIfRequested() -> Int32? {
  let arguments = CommandLine.arguments
  guard let flagIndex = arguments.firstIndex(of: "--install-pairing-token-file") else { return nil }
  guard arguments.indices.contains(flagIndex + 1) else { return 64 }

  let tokenURL = URL(fileURLWithPath: arguments[flagIndex + 1]).resolvingSymlinksInPath()
  guard let attributes = try? FileManager.default.attributesOfItem(atPath: tokenURL.path),
        let ownerID = attributes[.ownerAccountID] as? NSNumber,
        ownerID.uint32Value == geteuid(),
        let permissions = attributes[.posixPermissions] as? NSNumber,
        permissions.intValue & 0o077 == 0,
        let tokenData = try? Data(contentsOf: tokenURL, options: .mappedIfSafe),
        tokenData.count <= 512,
        let token = String(data: tokenData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
        !token.isEmpty else { return 65 }

  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: bootstrapKeychainService,
    kSecAttrAccount as String: bootstrapKeychainAccount,
  ]
  let update: [String: Any] = [kSecValueData as String: Data(token.utf8)]
  var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
  if status == errSecItemNotFound {
    var addition = query
    addition[kSecValueData as String] = Data(token.utf8)
    addition[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    status = SecItemAdd(addition as CFDictionary, nil)
  }
  guard status == errSecSuccess else { return status }
  try? FileManager.default.removeItem(at: tokenURL)
  return 0
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  private var window: NSWindow!
  private var webView: WKWebView!
  private var openingSplashView: NSImageView!
  private var desktopGateStatus: NSTextField!
  private var touchIDRetryButton: NSButton!
  private var hasRevealedWebContent = false
  private var isAuthenticatingWithTouchID = false
  private var hasPassedTouchID = false
  private var gateRequestID: UUID?
  private var gateTimeout: DispatchWorkItem?
  private var gateNavigation: WKNavigation?
  private var isEstablishingDesktopSession = false
  private var pendingBootstrapToken: String?
  private var pendingDeepLinkURL: URL?
  private let audioEngine = AVAudioEngine()
  private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
  private var recognitionTask: SFSpeechRecognitionTask?
  private let speechRecognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
  private var recognitionID = UUID()
  private var lastLevelSentAt: TimeInterval = 0
  private var recognitionActive = false
  private var staffTerminationObserver: NSObjectProtocol?
  private var localFlagsMonitor: Any?
  private let shortcutRecognizer = ChaoticaModifierChordRecognizer()

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.regular)

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
    configuration.userContentController.add(self, name: "chaoticaSpeech")
    configuration.userContentController.add(self, name: "chaoticaReminders")
    configuration.userContentController.addUserScript(WKUserScript(
      source: """
        window.ChaoticaNativeDesktop = true;
        window.ChaoticaNativeSpeech = Object.freeze({
          start: () => window.webkit?.messageHandlers?.chaoticaSpeech?.postMessage({ action: 'start' }),
          stop: () => window.webkit?.messageHandlers?.chaoticaSpeech?.postMessage({ action: 'stop' })
        });
        window.ChaoticaNativeReminders = Object.freeze({
          update: (configuration) => window.webkit?.messageHandlers?.chaoticaReminders?.postMessage({ action: 'update', ...configuration })
        });
      """,
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true
    ))

    configuration.userContentController.addUserScript(WKUserScript(
      source: "window.ChaoticaNativeSessionManaged = new URLSearchParams(window.location.search).get('native-opening') === '1';",
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true
    ))

    webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = true

    let startFrame = NSRect(x: 0, y: 0, width: 1440, height: 900)
    window = NSWindow(
      contentRect: startFrame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "CHAOTICA"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = false
    window.isOpaque = true
    window.backgroundColor = .black
    window.minSize = NSSize(width: 1024, height: 720)
    window.isRestorable = false
    window.collectionBehavior.insert(.fullScreenPrimary)
    window.center()

    let rootView = NSView(frame: startFrame)
    rootView.wantsLayer = true
    rootView.layer?.backgroundColor = NSColor.black.cgColor
    window.contentView = rootView

    openingSplashView = NSImageView(frame: rootView.bounds)
    openingSplashView.image = Bundle.main.url(forResource: "OpeningGate", withExtension: "png").flatMap(NSImage.init(contentsOf:))
    openingSplashView.imageScaling = .scaleAxesIndependently
    openingSplashView.autoresizingMask = [.width, .height]
    rootView.addSubview(openingSplashView)

    desktopGateStatus = NSTextField(labelWithString: "")
    desktopGateStatus.translatesAutoresizingMaskIntoConstraints = false
    desktopGateStatus.alignment = .center
    desktopGateStatus.textColor = NSColor(calibratedRed: 1.0, green: 0.72, blue: 0.84, alpha: 1.0)
    desktopGateStatus.font = NSFont.systemFont(ofSize: 18, weight: .semibold)
    desktopGateStatus.maximumNumberOfLines = 2
    desktopGateStatus.isHidden = true
    rootView.addSubview(desktopGateStatus)

    touchIDRetryButton = NSButton(title: "ENTER WITH TOUCH ID", target: self, action: #selector(retryTouchID))
    touchIDRetryButton.translatesAutoresizingMaskIntoConstraints = false
    touchIDRetryButton.isBordered = false
    touchIDRetryButton.controlSize = .large
    touchIDRetryButton.wantsLayer = true
    touchIDRetryButton.layer?.backgroundColor = NSColor(calibratedRed: 0.54, green: 0.08, blue: 0.29, alpha: 0.92).cgColor
    touchIDRetryButton.layer?.borderColor = NSColor(calibratedRed: 1.0, green: 0.76, blue: 0.86, alpha: 1.0).cgColor
    touchIDRetryButton.layer?.borderWidth = 2
    touchIDRetryButton.layer?.cornerRadius = 14
    touchIDRetryButton.attributedTitle = NSAttributedString(
      string: "ENTER WITH TOUCH ID",
      attributes: [
        .foregroundColor: NSColor.white,
        .font: NSFont.systemFont(ofSize: 17, weight: .bold),
      ]
    )
    touchIDRetryButton.isHidden = true
    rootView.addSubview(touchIDRetryButton)

    NSLayoutConstraint.activate([
      desktopGateStatus.centerXAnchor.constraint(equalTo: rootView.centerXAnchor),
      desktopGateStatus.bottomAnchor.constraint(equalTo: rootView.bottomAnchor, constant: -118),
      desktopGateStatus.widthAnchor.constraint(lessThanOrEqualTo: rootView.widthAnchor, multiplier: 0.72),
      touchIDRetryButton.centerXAnchor.constraint(equalTo: rootView.centerXAnchor),
      touchIDRetryButton.topAnchor.constraint(equalTo: desktopGateStatus.bottomAnchor, constant: 18),
      touchIDRetryButton.widthAnchor.constraint(equalToConstant: 290),
      touchIDRetryButton.heightAnchor.constraint(equalToConstant: 54),
    ])

    webView.frame = rootView.bounds
    webView.autoresizingMask = [.width, .height]
    webView.isHidden = true
    rootView.addSubview(webView)

    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.window.makeKeyAndOrderFront(nil)
      self.window.orderFrontRegardless()
      NSApp.activate(ignoringOtherApps: true)
      self.ensureStaffCompanionIsRunning()
      self.authenticateDesktopWithTouchID()
    }

    beginShortcutMonitoring()

    staffTerminationObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didTerminateApplicationNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
            app.bundleIdentifier == "com.chaotica.desk-shrine" else { return }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { self?.ensureStaffCompanionIsRunning() }
    }
  }

  func applicationDidBecomeActive(_ notification: Notification) {
    ensureStaffCompanionIsRunning()
  }

  @objc private func retryTouchID() {
    if hasPassedTouchID {
      enterFullScreenThenLoadWebContent()
    } else {
      authenticateDesktopWithTouchID()
    }
  }

  private func authenticateDesktopWithTouchID() {
    guard !isAuthenticatingWithTouchID, !hasPassedTouchID, !hasRevealedWebContent else { return }
    isAuthenticatingWithTouchID = true
    desktopGateStatus.isHidden = true
    touchIDRetryButton.isHidden = true

    let context = LAContext()
    context.localizedCancelTitle = "Not Now"
    var policyError: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &policyError) else {
      isAuthenticatingWithTouchID = false
      showDesktopGateStatus("TOUCH ID IS NOT AVAILABLE ON THIS MAC.", allowRetry: true)
      NSLog("CHAOTICA Touch ID unavailable: %@", policyError?.localizedDescription ?? "unknown error")
      return
    }

    context.evaluatePolicy(
      .deviceOwnerAuthenticationWithBiometrics,
      localizedReason: "Open your private CHAOTICA workspace"
    ) { [weak self] success, error in
      DispatchQueue.main.async {
        guard let self else { return }
        self.isAuthenticatingWithTouchID = false
        guard success else {
          self.showDesktopGateStatus(self.touchIDFailureMessage(for: error), allowRetry: true)
          let nsError = error as NSError?
          NSLog(
            "CHAOTICA Touch ID did not finish. domain=%@ code=%ld description=%@",
            nsError?.domain ?? "unknown",
            nsError?.code ?? -1,
            nsError?.localizedDescription ?? "unknown error"
          )
          return
        }
        self.hasPassedTouchID = true
        self.enterFullScreenThenLoadWebContent()
      }
    }
  }

  private func touchIDFailureMessage(for error: Error?) -> String {
    guard let laError = error as? LAError else { return "TOUCH ID DID NOT FINISH. TRY AGAIN." }
    switch laError.code {
    case .authenticationFailed:
      return "TOUCH ID DID NOT RECOGNIZE THAT FINGER. TRY AGAIN."
    case .biometryLockout:
      return "TOUCH ID IS LOCKED. UNLOCK THIS MAC ONCE, THEN TRY AGAIN."
    case .biometryNotAvailable, .biometryNotEnrolled:
      return "TOUCH ID IS NOT READY IN MAC SETTINGS."
    case .userCancel, .systemCancel, .appCancel:
      return "THE TOUCH ID PROMPT CLOSED BEFORE IT FINISHED. TRY AGAIN."
    default:
      return "TOUCH ID DID NOT FINISH. TRY AGAIN."
    }
  }

  private func enterFullScreenThenLoadWebContent() {
    guard hasPassedTouchID, gateRequestID == nil, !hasRevealedWebContent else { return }
    showDesktopGateStatus("TOUCH ID VERIFIED. CONNECTING TO CHAOTICA…", allowRetry: false)
    if !window.styleMask.contains(.fullScreen) { window.toggleFullScreen(nil) }

    let requestID = UUID()
    gateRequestID = requestID
    let timeout = DispatchWorkItem { [weak self] in
      guard let self, self.gateRequestID == requestID else { return }
      self.failDesktopGate("CHAOTICA TOOK TOO LONG TO CONNECT. TRY AGAIN.")
    }
    gateTimeout = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 14, execute: timeout)
    let gateURL = chaoticaURL.appending(queryItems: [URLQueryItem(name: "native-opening", value: "1")])
    gateNavigation = webView.load(URLRequest(url: gateURL, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 12))
  }

  private func finishDesktopGateRequest() {
    gateTimeout?.cancel()
    gateTimeout = nil
    gateRequestID = nil
    gateNavigation = nil
    isEstablishingDesktopSession = false
  }

  private func failDesktopGate(_ message: String, allowRetry: Bool = true) {
    finishDesktopGateRequest()
    webView.stopLoading()
    showDesktopGateStatus(message, allowRetry: allowRetry)
  }

  private func showDesktopGateStatus(_ message: String, allowRetry: Bool) {
    desktopGateStatus.stringValue = message
    desktopGateStatus.isHidden = false
    touchIDRetryButton.isHidden = !allowRetry
  }

  private func readBootstrapTokenFromKeychain() -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: bootstrapKeychainService,
      kSecAttrAccount as String: bootstrapKeychainAccount,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data,
          let token = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
          !token.isEmpty else { return nil }
    return token
  }

  private func deleteBootstrapTokenFromKeychain() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: bootstrapKeychainService,
      kSecAttrAccount as String: bootstrapKeychainAccount,
    ]
    let status = SecItemDelete(query as CFDictionary)
    if status != errSecSuccess && status != errSecItemNotFound {
      NSLog("CHAOTICA could not remove the used desktop pairing from Keychain. status=%d", status)
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    true
  }

  func applicationWillTerminate(_ notification: Notification) {
    stopNativeSpeech(notify: false)
    if let localFlagsMonitor { NSEvent.removeMonitor(localFlagsMonitor) }
    if let staffTerminationObserver {
      NSWorkspace.shared.notificationCenter.removeObserver(staffTerminationObserver)
    }
  }

  private func beginShortcutMonitoring() {
    localFlagsMonitor = NSEvent.addLocalMonitorForEvents(matching: .flagsChanged) { [weak self] event in
      if self?.shortcutRecognizer.ingest(event.modifierFlags) == .close {
        DispatchQueue.main.async { NSApp.terminate(nil) }
      }
      return event
    }
  }

  private func ensureStaffCompanionIsRunning() {
    let bundleIdentifier = "com.chaotica.desk-shrine"
    guard NSRunningApplication.runningApplications(withBundleIdentifier: bundleIdentifier).isEmpty else { return }
    let companion = URL(fileURLWithPath: "/Applications/CHAOTICA Staff.app")
    guard FileManager.default.fileExists(atPath: companion.path) else { return }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = false
    configuration.addsToRecentItems = false
    NSWorkspace.shared.openApplication(at: companion, configuration: configuration) { _, _ in }
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? [String: Any] else { return }

    if message.name == "chaoticaReminders", body["action"] as? String == "update" {
      saveStaffReminderConfiguration(body)
      return
    }

    guard message.name == "chaoticaSpeech", let action = body["action"] as? String else { return }

    if action == "start" {
      startNativeSpeech()
    } else if action == "stop" {
      stopNativeSpeech(notify: false)
    }
  }

  private func saveStaffReminderConfiguration(_ body: [String: Any]) {
    guard let reminderTimes = body["reminderTimes"] as? [String],
          let summationTime = body["summationTime"] as? String,
          let configuration = ChaoticaStaffReminderConfiguration.validated(
            reminderTimes: reminderTimes,
            summationTime: summationTime
          ),
          let data = try? JSONEncoder().encode(configuration) else { return }
    let directory = ChaoticaStaffReminderConfiguration.storageURL.deletingLastPathComponent()
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try data.write(to: ChaoticaStaffReminderConfiguration.storageURL, options: .atomic)
    } catch {
      NSLog("CHAOTICA could not save the Staff reminder schedule: %@", error.localizedDescription)
    }
  }

  func application(_ application: NSApplication, open urls: [URL]) {
    guard let url = urls.first, url.scheme?.lowercased() == "chaotica" else { return }
    let route = url.host?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !route.isEmpty else { return }
    var destinationParts = URLComponents(string: "https://www.tellnolies.app/\(route)")!
    destinationParts.queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
    guard let destination = destinationParts.url else { return }
    pendingDeepLinkURL = destination
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    if hasRevealedWebContent {
      pendingDeepLinkURL = nil
      webView.load(URLRequest(url: destination))
    } else if !isAuthenticatingWithTouchID {
      retryTouchID()
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }

    if ["mailto", "tel"].contains(url.scheme?.lowercased() ?? "") {
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }

    decisionHandler(.allow)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if hasRevealedWebContent {
      webView.reload()
    } else if gateRequestID != nil {
      failDesktopGate("CHAOTICA’S WINDOW COULD NOT FINISH LOADING. TRY AGAIN.")
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard let requestID = gateRequestID, navigation === gateNavigation else { return }
    guard webView.url?.scheme == chaoticaURL.scheme, webView.url?.host == chaoticaURL.host else {
      failDesktopGate("CHAOTICA COULD NOT VERIFY THIS CONNECTION. TRY AGAIN.")
      return
    }
    verifyDesktopSessionAndReveal(requestID: requestID)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    guard gateRequestID != nil, navigation === gateNavigation else { return }
    failDesktopGate("CHAOTICA COULD NOT LOAD. CHECK YOUR CONNECTION AND TRY AGAIN.")
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
  }

  private func establishTrustedDesktopSession(using token: String, requestID: UUID) {
    guard !isEstablishingDesktopSession else { return }
    isEstablishingDesktopSession = true
    guard let tokenData = try? JSONEncoder().encode(token),
          let tokenJSON = String(data: tokenData, encoding: .utf8) else {
      failDesktopGate("CHAOTICA COULD NOT READ THIS MAC'S SECURE PAIRING.", allowRetry: false)
      return
    }
    let script = """
      return fetch('/api/chaotica-auth/trusted-device/native', {
        method: 'POST',
        signal: AbortSignal.timeout(7000),
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: \(tokenJSON) })
      }).then(async response => {
        const body = await response.json().catch(() => ({}));
        return response.ok ? 'paired' : `rejected:${response.status}:${body.error || 'unknown'}`;
      })
    """
    webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
      DispatchQueue.main.async {
        guard let self, self.gateRequestID == requestID else { return }
        self.isEstablishingDesktopSession = false
        switch result {
        case .success(let value):
          guard let outcome = value as? String, outcome == "paired" else {
            let reason = (value as? String)?.replacingOccurrences(of: "rejected:", with: "") ?? "missing_webkit_result"
            if ["400:", "401:", "410:"].contains(where: { reason.hasPrefix($0) }) {
              self.deleteBootstrapTokenFromKeychain()
              self.pendingBootstrapToken = nil
              self.failDesktopGate("THIS MAC NEEDS A FRESH SECURE PAIRING.", allowRetry: false)
            } else {
              self.failDesktopGate("CHAOTICA COULD NOT FINISH SECURE PAIRING. TRY AGAIN.")
            }
            NSLog("CHAOTICA trusted desktop pairing rejected: %@", reason)
            return
          }
          self.deleteBootstrapTokenFromKeychain()
          self.pendingBootstrapToken = nil
          self.revealWebContentWhenOpeningSceneIsReady(requestID: requestID)
        case .failure(let error):
          self.failDesktopGate("THIS MAC COULD NOT FINISH ITS SECURE PAIRING. TRY AGAIN.")
          NSLog("CHAOTICA trusted desktop pairing failed: %@", error.localizedDescription)
        }
      }
    }
  }

  private func verifyDesktopSessionAndReveal(requestID: UUID) {
    let script = """
      return fetch('/api/chaotica-auth/session', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7000) })
        .then(response => { if (!response.ok) throw new Error('session'); return response.json(); })
        .then(payload => payload.authorized === true ? 'authorized' : 'unauthorized')
        .catch(() => 'unreachable')
    """
    webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
      DispatchQueue.main.async {
        guard let self, self.gateRequestID == requestID else { return }
        guard case .success(let value) = result, let outcome = value as? String, outcome != "unreachable" else {
          self.failDesktopGate("CHAOTICA COULD NOT VERIFY YOUR SESSION. TRY AGAIN.")
          return
        }
        if outcome == "authorized" {
          if self.pendingBootstrapToken != nil { self.deleteBootstrapTokenFromKeychain() }
          self.pendingBootstrapToken = nil
          self.revealWebContentWhenOpeningSceneIsReady(requestID: requestID)
        } else {
          self.pairDesktopIfNeeded(requestID: requestID)
        }
      }
    }
  }

  private func pairDesktopIfNeeded(requestID: UUID) {
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      guard let self else { return }
      let token = self.readBootstrapTokenFromKeychain()
      DispatchQueue.main.async {
        guard self.gateRequestID == requestID else { return }
        self.pendingBootstrapToken = token
        if let token {
          self.establishTrustedDesktopSession(using: token, requestID: requestID)
        } else {
          self.failDesktopGate("THIS MAC NEEDS A NEW SECURE PAIRING.", allowRetry: false)
        }
      }
    }
  }

  private func revealWebContentWhenOpeningSceneIsReady(requestID: UUID) {
    // The web page contains the same dormant gate as the native splash.  Once
    // navigation completes, reveal it directly instead of polling a CSS class
    // or image state that can change between deployments and trap the app on
    // its static safety frame.
    guard !hasRevealedWebContent, gateRequestID == requestID else { return }
    webView.evaluateJavaScript("window.ChaoticaNativeSessionVerified = true; window.dispatchEvent(new Event('chaotica-native-session-verified'));") { [weak self] _, error in
      guard let self, self.gateRequestID == requestID else { return }
      if error != nil {
        self.failDesktopGate("CHAOTICA COULD NOT OPEN THE HEART GATE. TRY AGAIN.")
        return
      }
      self.finishDesktopGateRequest()
      self.revealVerifiedWebContent()
    }
  }

  private func revealVerifiedWebContent() {
    hasRevealedWebContent = true
    desktopGateStatus.isHidden = true

    webView.alphaValue = 0
    webView.isHidden = false
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.2
      self.webView.animator().alphaValue = 1
      self.openingSplashView.animator().alphaValue = 0
    } completionHandler: {
      self.openingSplashView.removeFromSuperview()
      if let destination = self.pendingDeepLinkURL {
        self.pendingDeepLinkURL = nil
        self.webView.load(URLRequest(url: destination, cachePolicy: .reloadIgnoringLocalCacheData))
      }
    }
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = navigationAction.request.url {
      webView.load(URLRequest(url: url))
    }
    return nil
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = "CHAOTICA"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = "CHAOTICA"
    alert.informativeText = message
    alert.addButton(withTitle: "Continue")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { response in completionHandler(response == .alertFirstButtonReturn) }
  }

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { response in
      completionHandler(response == .OK ? panel.urls : nil)
    }
  }

  private func startNativeSpeech() {
    guard !recognitionActive else { return }
    recognitionActive = true
    endRecognitionResources()
    SFSpeechRecognizer.requestAuthorization { [weak self] authorization in
      DispatchQueue.main.async {
        guard let self else { return }
        guard self.recognitionActive else { return }
        guard authorization == .authorized else {
          self.recognitionActive = false
          self.sendSpeechEvent(type: "error", message: "Allow CHAOTICA in Privacy & Security > Speech Recognition, then select LISTEN AGAIN.")
          return
        }
        AVCaptureDevice.requestAccess(for: .audio) { granted in
          DispatchQueue.main.async {
            guard self.recognitionActive else { return }
            guard granted else {
              self.recognitionActive = false
              self.sendSpeechEvent(type: "error", message: "Allow CHAOTICA in Privacy & Security > Microphone, then select LISTEN AGAIN.")
              return
            }
            self.beginNativeRecognition()
          }
        }
      }
    }
  }

  private func beginNativeRecognition() {
    guard let speechRecognizer, speechRecognizer.isAvailable else {
      recognitionActive = false
      sendSpeechEvent(type: "error", message: "Apple Speech Recognition is unavailable. Check your internet connection, then select LISTEN AGAIN.")
      return
    }

    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    recognitionRequest = request
    let currentRecognitionID = UUID()
    recognitionID = currentRecognitionID

    let inputNode = audioEngine.inputNode
    inputNode.removeTap(onBus: 0)
    let inputFormat = inputNode.inputFormat(forBus: 0)
    guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0 else {
      recognitionActive = false
      sendSpeechEvent(type: "error", message: "CHAOTICA cannot find an active microphone. Connect or select a microphone, then choose LISTEN AGAIN.")
      return
    }
    inputNode.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self, weak request] buffer, _ in
      request?.append(buffer)
      self?.sendAudioLevel(from: buffer)
    }

    do {
      audioEngine.prepare()
      try audioEngine.start()
      sendSpeechEvent(type: "listening")
      DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
        guard let self, self.recognitionID == currentRecognitionID else { return }
        self.sendSpeechEvent(type: "quiet")
      }
      recognitionTask = speechRecognizer.recognitionTask(with: request) { [weak self] result, error in
        guard let self, self.recognitionID == currentRecognitionID else { return }
        if let transcript = result?.bestTranscription.formattedString, !transcript.isEmpty {
          self.sendSpeechEvent(type: "result", transcript: transcript)
        }
        if let error {
          self.stopNativeSpeech(notify: false)
          self.sendSpeechEvent(type: "error", message: self.speechErrorMessage(error))
        } else if result?.isFinal == true {
          self.stopNativeSpeech(notify: true)
        }
      }
    } catch {
      stopNativeSpeech(notify: false)
      sendSpeechEvent(type: "error", message: "CHAOTICA could not start the microphone. Select LISTEN AGAIN.")
    }
  }

  private func stopNativeSpeech(notify: Bool) {
    recognitionID = UUID()
    recognitionActive = false
    endRecognitionResources()
    if notify { sendSpeechEvent(type: "ended") }
  }

  private func endRecognitionResources() {
    audioEngine.stop()
    audioEngine.inputNode.removeTap(onBus: 0)
    recognitionRequest?.endAudio()
    recognitionTask?.cancel()
    recognitionRequest = nil
    recognitionTask = nil
  }

  private func sendAudioLevel(from buffer: AVAudioPCMBuffer) {
    let now = ProcessInfo.processInfo.systemUptime
    guard now - lastLevelSentAt > 0.08,
          let samples = buffer.floatChannelData?.pointee,
          buffer.frameLength > 0 else { return }
    lastLevelSentAt = now
    let count = Int(buffer.frameLength)
    var energy: Float = 0
    for index in 0..<count { energy += samples[index] * samples[index] }
    let rms = sqrt(energy / Float(count))
    sendSpeechEvent(type: "level", level: min(1, max(0, rms * 16)))
  }

  private func speechErrorMessage(_ error: Error) -> String {
    let description = (error as NSError).localizedDescription.lowercased()
    if description.contains("permission") || description.contains("authorization") {
      return "Allow CHAOTICA in Privacy & Security > Speech Recognition, then select LISTEN AGAIN."
    }
    if description.contains("network") || description.contains("internet") {
      return "Apple Speech Recognition needs an internet connection. Reconnect, then select LISTEN AGAIN."
    }
    return "Apple Speech Recognition could not hear the oath. Select LISTEN AGAIN and speak clearly."
  }

  private func sendSpeechEvent(type: String, transcript: String? = nil, message: String? = nil, level: Float? = nil) {
    var payload: [String: Any] = ["type": type]
    if let transcript { payload["transcript"] = transcript }
    if let message { payload["message"] = message }
    if let level { payload["level"] = level }
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let json = String(data: data, encoding: .utf8) else { return }
    DispatchQueue.main.async { [weak self] in
      self?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('chaotica-native-speech', { detail: \(json) }));")
    }
  }

  @available(macOS 12.0, *)
  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.grant)
  }
}

if let pairingInstallStatus = installBootstrapTokenFromCommandLineIfRequested() {
  exit(pairingInstallStatus)
}

let app = NSApplication.shared
let appDelegate = AppDelegate()
app.delegate = appDelegate
app.setActivationPolicy(.regular)
app.run()
