import SwiftUI
import WidgetKit

enum WidgetStyle {
    static let green = Color(red: 0.39, green: 0.88, blue: 0.78)
    static let red = Color(red: 1, green: 0.56, blue: 0.64)
    static let amber = Color(red: 1, green: 0.78, blue: 0.43)
    static let purple = Color(red: 0.79, green: 0.72, blue: 1)
    static let sky = Color(red: 0.60, green: 0.85, blue: 1)
    static let primary = Color(red: 0.95, green: 0.97, blue: 1)
    static let muted = Color(red: 0.70, green: 0.77, blue: 0.84)
    static let line = Color(red: 0.22, green: 0.30, blue: 0.39)
    static let background = LinearGradient(
        colors: [Color(red: 0.08, green: 0.19, blue: 0.24),
                 Color(red: 0.065, green: 0.11, blue: 0.17),
                 Color(red: 0.11, green: 0.13, blue: 0.22)],
        startPoint: .topLeading, endPoint: .bottomTrailing
    )

    static func clock(_ ts: Double) -> String {
        let time = Calendar.current.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: ts / 1000))
        return String(format: "%02d:%02d", time.hour ?? 0, time.minute ?? 0)
    }

    static func amount(_ value: Double?) -> String {
        guard let value else { return "—" }
        return String(format: value.rounded() == value ? "%.0f" : "%.1f", value)
    }
}

extension WidgetEntry {
    var hebrew: Bool {
        if let code = snapshot?.locale { return code == "he" }
        return Locale.preferredLanguages.first?.hasPrefix("he") == true
    }

    func text(_ en: String, _ he: String) -> String { hebrew ? he : en }

    func url(_ destination: String) -> URL {
        URL(string: "shanidms22://widget/" + (snapshot == nil ? "settings" : destination))!
    }

    func glucoseColor(_ value: Double) -> Color {
        guard let snapshot else { return WidgetStyle.muted }
        if value < snapshot.low { return WidgetStyle.red }
        if value > snapshot.high { return WidgetStyle.amber }
        return WidgetStyle.green
    }
}

enum WidgetKind: String {
    case graph = "com.shanidms22.widgets.graph"
    case summary = "com.shanidms22.widgets.summary"
    case meals = "com.shanidms22.widgets.meals"
}

struct WidgetSurface: View {
    let entry: WidgetEntry
    let kind: WidgetKind

    var body: some View {
        Group {
            if entry.snapshot == nil {
                VStack(spacing: 7) {
                    Image(systemName: kind == .meals ? "fork.knife" : "waveform.path.ecg")
                        .font(.title2).foregroundStyle(WidgetStyle.green)
                    Text("ShaniDMS").font(.headline)
                    Text(entry.text("Open the app to update your widget", "לרענון הנתונים יש לפתוח את האפליקציה"))
                        .font(.caption).foregroundStyle(WidgetStyle.muted)
                        .multilineTextAlignment(.center).lineLimit(3)
                }.padding(12)
            } else {
                switch kind {
                case .graph: GraphWidgetView(entry: entry)
                case .summary: SummaryWidgetView(entry: entry)
                case .meals: MealWidgetView(entry: entry)
                }
            }
        }
        .privacySensitive()
        .foregroundStyle(WidgetStyle.primary)
        .environment(\.layoutDirection, entry.hebrew && kind != .graph ? .rightToLeft : .leftToRight)
        .widgetURL(entry.url(kind == .graph ? "day-graph" : kind == .meals ? "meals" : "daily-overview"))
    }
}
