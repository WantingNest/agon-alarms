import SwiftUI
import AlarmKit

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
    }

    @Published var status = ""
    @Published var items: [Item] = []
    @Published var allowed = false

    private let key = "agon.items"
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
            let config = AlarmManager.AlarmConfiguration<AgonMeta>.alarm(schedule: .fixed(date), attributes: attrs)
            do {
                _ = try await manager.schedule(id: id, configuration: config)
                items.append(Item(id: id, date: date, label: label))
                ok += 1
            } catch {
                status = "Couldn't set one alarm: \(error.localizedDescription)"
            }
        }
        items.sort { $0.date < $1.date }
        save()
        if ok > 0 { status = "Set \(ok) alarm\(ok == 1 ? "" : "s")." }
        else if status.isEmpty { status = "No upcoming times to set." }
    }

    func test() async {
        await set([(Date().addingTimeInterval(60), "Agōn test alarm")], replace: false)
    }

    // MARK: links from Agōn
    //   agonalarm://set?a=2026-12-18T07:29|Time%20for%20leg%20day&a=...   (replaces Agōn's alarms)
    //   agonalarm://set?keep=1&a=...                                       (adds to them)
    //   agonalarm://clear

    func handle(_ url: URL) async {
        guard url.scheme == "agonalarm" else { return }
        if url.host == "clear" { clearAll(); status = "Cleared all Agōn alarms."; return }
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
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
