import AppIntents
import SwiftUI
import WidgetKit

struct SelectHoursIntent: AppIntent {
    static var title: LocalizedStringResource = "Change graph range"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = false
    static let key = "graphHours"

    @Parameter(title: "Hours") var hours: Int

    init() {}
    init(hours: Int) { self.hours = hours }

    static var selected: Int {
        let hours = UserDefaults.standard.integer(forKey: key)
        return (1...3).contains(hours) ? hours : 3
    }

    func perform() async throws -> some IntentResult {
        if (1...3).contains(hours), hours != Self.selected {
            UserDefaults.standard.set(hours, forKey: Self.key)
            WidgetCenter.shared.reloadTimelines(ofKind: WidgetKind.graph.rawValue)
        }
        return .result()
    }
}

private struct Provider: TimelineProvider {
    let kind: WidgetKind

    func placeholder(in context: Context) -> WidgetEntry {
        WidgetEntry(date: Date(), snapshot: nil, hours: 3)
    }

    private func current() -> WidgetEntry {
        let snapshot = WidgetStorage.load().flatMap { WidgetSnapshot.decode($0.0.payload) }
        return WidgetEntry(date: Date(), snapshot: snapshot, hours: SelectHoursIntent.selected)
    }

    func getSnapshot(in context: Context, completion: @escaping (WidgetEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : current())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WidgetEntry>) -> Void) {
        Task {
            if kind != .meals, let (record, source) = WidgetStorage.load(),
               var cached = WidgetSnapshot.decode(record.payload),
               Date().timeIntervalSince1970 * 1000 - cached.generatedAtMs >= 300_000 {
                if let update = await WidgetRefresh.fetch(cached, source: source) {
                    cached = update
                } else {
                    cached.historyStale = true
                    cached.loop = nil
                }
                if let data = try? JSONEncoder().encode(cached) {
                    _ = WidgetStorage.replace(record, with: data)
                }
            }
            // Reread even on failure. The host may have signed out, switched
            // profiles or published a newer record during the network request.
            let first = current()
            let entries = first.timelineDates().map {
                WidgetEntry(date: $0, snapshot: first.snapshot, hours: first.hours)
            }
            let delay: TimeInterval = kind == .meals && first.snapshot != nil ? 1800 : 300
            completion(Timeline(entries: entries, policy: .after(first.date.addingTimeInterval(delay))))
        }
    }
}

private struct HomeWidget {
    let kind: WidgetKind
    let name: String
    let detail: String

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind.rawValue, provider: Provider(kind: kind)) { entry in
            WidgetSurface(entry: entry, kind: kind)
                .containerBackground(for: .widget) { WidgetStyle.background }
        }
        .configurationDisplayName(Text(verbatim: name))
        .description(Text(verbatim: detail))
        .supportedFamilies(kind == .summary ? [.systemSmall, .systemMedium, .systemLarge] : [.systemMedium])
        .contentMarginsDisabled()
    }
}

private var hebrew: Bool { Locale.preferredLanguages.first?.hasPrefix("he") == true }

private struct Summary: Widget {
    var body: some WidgetConfiguration {
        HomeWidget(kind: .summary, name: hebrew ? "מבט יומי" : "Glucose summary",
                   detail: hebrew ? "סוכר, זמן בטווח ואינסולין להיום" : "Glucose, time in range and today’s insulin.").body
    }
}

private struct Graph: Widget {
    var body: some WidgetConfiguration {
        HomeWidget(kind: .graph, name: hebrew ? "גרף סוכר" : "Glucose graph",
                   detail: hebrew ? "שעה עד שלוש שעות ותחזית Loop" : "One to three hours of readings and the Loop forecast.").body
    }
}

private struct Meals: Widget {
    var body: some WidgetConfiguration {
        HomeWidget(kind: .meals, name: hebrew ? "ארוחות אחרונות" : "Recent meals",
                   detail: hebrew ? "הארוחות ביומן וקיצורים להוספה" : "Review your journal or start a new meal entry.").body
    }
}

#if !WIDGET_TEST_HARNESS
@main
#endif
struct ShaniWidgetsBundle: WidgetBundle {
    var body: some Widget {
        Summary()
        Graph()
        Meals()
    }
}
