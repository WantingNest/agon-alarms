import SwiftUI
import AlarmKit
import ActivityKit

/// Agōn's alarms carry no extra data.
struct AgonMeta: AlarmMetadata {}

/// Schedules real system alarms (AlarmKit) — they ring on silent, on the lock screen, with the app closed.
@MainActor
final class AlarmService: ObservableObject {
    static let shared = AlarmService()

    struct Item: Codable, Identifiable, Hashable {
        var id: UUID
        var date: Date
        var label: String
        var sound: String? = nil
    }

    @Published var status = ""
    @Published var items: [Item] = []
    @Published var allowed = false
    /// The coach's voice and how they phrase the alarm, sent by Agōn ("{t}" = "Time for leg day").
    var voice: String? { get { UserDefaults.standard.string(forKey: "agon.voice") } set { UserDefaults.standard.set(newValue, forKey: "agon.voice") } }
    var phrase: String? { get { UserDefaults.standard.string(forKey: "agon.phrase") } set { UserDefaults.standard.set(newValue, forKey: "agon.phrase") } }
    @Published var useVoice: Bool = UserDefaults.standard.object(forKey: "agon.useVoice") as? Bool ?? true {
        didSet { UserDefaults.standard.set(useVoice, forKey: "agon.useVoice") }
    }

    func spoken(_ label: String) -> String? {
        guard useVoice, voice != nil, label != "Something on your schedule" else { return nil }
        let p = phrase ?? "{t}!"
        let lower = label.prefix(1).lowercased() + label.dropFirst()
        return p.replacingOccurrences(of: "{tl}", with: lower).replacingOccurrences(of: "{t}", with: label)
    }

    private let key = "agon.items"
    static let server = "https://agon-board.willverwey.workers.dev"
    @Published var syncCode: String? = UserDefaults.standard.string(forKey: "agon.sync.code")
    @Published var lastSync: Date? = UserDefaults.standard.object(forKey: "agon.sync.at") as? Date
    private var lastUpdated: Double { get { UserDefaults.standard.double(forKey: "agon.sync.updated") } set { UserDefaults.standard.set(newValue, forKey: "agon.sync.updated") } }
    private let manager = AlarmManager.shared

    init() {
        load()
        allowed = manager.authorizationState == .authorized
    }

    // MARK: storage

    private func load() {
        guard let d = UserDefaults.standard.data(forKey: key),
              let v = try? JSONDecoder().decode([Item].self, from: d) else { return }
        items = v.filter { $0.date > Date() }
    }

    private func save() {
        UserDefaults.standard.set(try? JSONEncoder().encode(items), forKey: key)
    }

    // MARK: permission

    @discardableResult
    func authorize() async -> Bool {
        switch manager.authorizationState {
        case .authorized: allowed = true; return true
        case .denied: allowed = false; return false
        default: break
        }
        let state = (try? await manager.requestAuthorization()) ?? .denied
        allowed = state == .authorized
        return allowed
    }

    // MARK: alarms

    func clearAll() {
        for it in items { try? manager.cancel(id: it.id) }
        items = []
        save()
    }

    func set(_ list: [(Date, String)], replace: Bool) async {
        guard await authorize() else {
            status = "Alarms are off. Turn them on in Settings → Apps → Agōn Alarms."
            return
        }
        if replace { clearAll() }
        status = ""
        var ok = 0
        for (date, label) in list where date > Date() {
            let id = UUID()
            let alert = AlarmPresentation.Alert(
                title: LocalizedStringResource(stringLiteral: label),
                stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle")
            )
            let attrs = AlarmAttributes<AgonMeta>(
                presentation: AlarmPresentation(alert: alert),
                metadata: AgonMeta(),
                tintColor: Color(red: 1.0, green: 0.48, blue: 0.10)
            )
            var soundName: String? = nil
            if let v = voice, let text = spoken(label) { soundName = await CoachSound.make(voice: v, text: text) }
            let config = AlarmManager.AlarmConfiguration<AgonMeta>.alarm(
                schedule: .fixed(date), attributes: attrs,
                sound: soundName.map { AlertConfiguration.AlertSound.named($0) } ?? .default)
            do {
                _ = try await manager.schedule(id: id, configuration: config)
                items.append(Item(id: id, date: date, label: label, sound: soundName))
                ok += 1
            } catch {
                status = "Couldn't set one alarm: \(error.localizedDescription)"
            }
        }
        items.sort { $0.date < $1.date }
        save()
        CoachSound.prune(keep: Set(items.compactMap(\.sound)))
        let voiced = items.filter { $0.sound != nil }.count
        if ok > 0 { status = "Set \(ok) alarm\(ok == 1 ? "" : "s")." + (voice != nil && useVoice ? (voiced > 0 ? " \(voiced) with your coach's voice." : " Coach voice unavailable right now — using the standard sound.") : "") }
        else if status.isEmpty { status = "No upcoming times to set." }
    }

    func test() async {
        await set([(Date().addingTimeInterval(60), "Time to test your alarm")], replace: false)
    }

    // MARK: links from Agōn
    //   agonalarm://set?a=2026-12-18T07:29|Time%20for%20leg%20day&a=...   (replaces Agōn's alarms)
    //   agonalarm://set?keep=1&a=...                                       (adds to them)
    //   agonalarm://clear

    // MARK: inside the Agōn app — the page sends its schedule straight here

    /// First launch: ask for alarm permission straight away (Apple's "Allow" pop-up).
    func firstLaunch() async {
        if !UserDefaults.standard.bool(forKey: "agon.asked") {
            UserDefaults.standard.set(true, forKey: "agon.asked")
            await authorize()
        } else {
            allowed = manager.authorizationState == .authorized
        }
    }

    /// rows: [[1, "v:<voice>"], [2, "s:<phrase>"], [epochMs, label], …]
    func apply(rows: [[Any]]) async {
        let sig = rows.map { $0.map { "\($0)" }.joined(separator: "|") }.joined(separator: "\n") + "|\(useVoice)"
        if sig == UserDefaults.standard.string(forKey: "agon.sig"), !items.isEmpty || rows.count <= 2 { return }
        var list: [(Date, String)] = []
        for row in rows where row.count >= 2 {
            guard let ms = (row[0] as? NSNumber)?.doubleValue else { continue }
            let label = row[1] as? String ?? "Agōn"
            if ms < 1000 {
                if label.hasPrefix("v:") { voice = String(label.dropFirst(2)) }
                if label.hasPrefix("s:") { phrase = String(label.dropFirst(2)) }
                continue
            }
            list.append((Date(timeIntervalSince1970: ms / 1000), label))
        }
        await set(list, replace: true)
        if allowed { UserDefaults.standard.set(sig, forKey: "agon.sig") }
    }

    // MARK: auto-update — Agōn uploads your next week; this pulls it and resets the alarms when it changed

    func link(_ code: String) async {
        syncCode = code
        UserDefaults.standard.set(code, forKey: "agon.sync.code")
        lastUpdated = 0
        await sync(force: true)
    }

    func unlink() {
        syncCode = nil
        UserDefaults.standard.removeObject(forKey: "agon.sync.code")
        status = "Auto-update is off."
    }

    /// Returns true when it ran (even if nothing changed).
    @discardableResult
    func sync(force: Bool = false) async -> Bool {
        guard let code = syncCode,
              let url = URL(string: "\(Self.server)/sched?code=\(code.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? code)") else { return false }
        struct Payload: Decodable { let items: [[Item2]]; let updated: Double }
        enum Item2: Decodable {
            case n(Double), s(String)
            init(from d: Decoder) throws {
                let c = try d.singleValueContainer()
                if let v = try? c.decode(Double.self) { self = .n(v) } else { self = .s(try c.decode(String.self)) }
            }
        }
        do {
            var req = URLRequest(url: url); req.cachePolicy = .reloadIgnoringLocalCacheData; req.timeoutInterval = 20
            let (data, _) = try await URLSession.shared.data(for: req)
            let p = try JSONDecoder().decode(Payload.self, from: data)
            lastSync = Date(); UserDefaults.standard.set(lastSync, forKey: "agon.sync.at")
            if !force && p.updated == lastUpdated && !items.isEmpty { return true }
            var list: [(Date, String)] = []
            for row in p.items {
                guard row.count >= 2, case .n(let ms) = row[0] else { continue }
                var label = "Agōn"; if case .s(let l) = row[1] { label = l }
                if ms < 1000 {   // settings rows from Agōn
                    if label.hasPrefix("v:") { voice = String(label.dropFirst(2)) }
                    if label.hasPrefix("s:") { phrase = String(label.dropFirst(2)) }
                    continue
                }
                list.append((Date(timeIntervalSince1970: ms / 1000), label))
            }
            await set(list, replace: true)
            lastUpdated = p.updated
            if list.isEmpty { status = "Connected. Nothing coming up in your routine yet." }
            return true
        } catch {
            status = "Couldn't reach Agōn to update: \(error.localizedDescription)"
            return false
        }
    }

    func handle(_ url: URL) async {
        guard url.scheme == "agonalarm" else { return }
        if url.host == "clear" { clearAll(); status = "Cleared all Agōn alarms."; return }
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if url.host == "link", let code = q.first(where: { $0.name == "code" })?.value, code.count >= 20 {
            await link(code); return
        }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        var list: [(Date, String)] = []
        for it in q where it.name == "a" {
            guard let v = it.value else { continue }
            let parts = v.split(separator: "|", maxSplits: 1).map(String.init)
            guard let d = f.date(from: parts[0]) else { continue }
            list.append((d, parts.count > 1 && !parts[1].isEmpty ? parts[1] : "Agōn"))
        }
        await set(list, replace: !q.contains { $0.name == "keep" })
    }
}
