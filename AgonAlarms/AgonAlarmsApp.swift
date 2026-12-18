import SwiftUI

@main
struct AgonAlarmsApp: App {
    @StateObject private var svc = AlarmService.shared

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(svc)
                .preferredColorScheme(.dark)
                .onOpenURL { url in Task { await svc.handle(url) } }
        }
    }
}

private let orange = Color(red: 1.0, green: 0.48, blue: 0.10)
private let bg = Color(red: 0.035, green: 0.04, blue: 0.06)
private let card = Color(red: 0.07, green: 0.08, blue: 0.11)

struct ContentView: View {
    @EnvironmentObject var svc: AlarmService

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Agōn Alarms").font(.system(size: 30, weight: .bold))
                Text("Tap “Add to Clock” in Agōn and your routine shows up here as real alarms — they ring on silent and with the app closed.")
                    .font(.subheadline).foregroundStyle(.secondary)

                if !svc.status.isEmpty {
                    Text(svc.status).font(.callout.weight(.semibold)).foregroundStyle(orange)
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
                }

                if !svc.allowed {
                    Button { Task { await svc.authorize() } } label: {
                        Label("Allow alarms", systemImage: "alarm.fill").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent).tint(orange).controlSize(.large)
                }

                Text("UPCOMING").font(.caption.monospaced().weight(.semibold)).foregroundStyle(.secondary).padding(.top, 6)
                if svc.items.isEmpty {
                    Text("No alarms yet.").foregroundStyle(.secondary)
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                        .background(card, in: RoundedRectangle(cornerRadius: 14))
                } else {
                    ForEach(svc.items) { it in
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(it.date, format: .dateTime.hour().minute()).font(.title3.monospacedDigit().weight(.bold))
                                Text(it.date, format: .dateTime.weekday(.wide).day().month()).font(.caption).foregroundStyle(.secondary)
                            }
                            Text(it.label).font(.subheadline).lineLimit(2)
                            Spacer()
                        }
                        .padding(14).background(card, in: RoundedRectangle(cornerRadius: 14))
                    }
                }

                HStack(spacing: 10) {
                    Button { Task { await svc.test() } } label: {
                        Label("Test in 1 min", systemImage: "bell.badge").frame(maxWidth: .infinity)
                    }.buttonStyle(.bordered).tint(orange)
                    Button(role: .destructive) { svc.clearAll() } label: {
                        Label("Clear all", systemImage: "trash").frame(maxWidth: .infinity)
                    }.buttonStyle(.bordered).disabled(svc.items.isEmpty)
                }
                .controlSize(.large).padding(.top, 6)
            }
            .padding(20)
        }
        .background(bg.ignoresSafeArea())
    }
}
