import AppIntents
import SwiftUI
import UIKit
import WidgetKit

// Simulator-only host. These fixtures are never linked into the app or extension.
@main
@MainActor
struct WidgetChecks: App {
    var body: some Scene {
        WindowGroup {
            Color.clear.task {
                guard let run = ProcessInfo.processInfo.environment["RUN_ID"] else { return }
                let output = URL.documentsDirectory.appending(path: run)
                let status = output.appending(path: "status")
                do {
                    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
                    try await Self.verifyRanges()
                    try Self.verify()
                    try Self.render(to: output)
                    try "Widget checks passed\n".write(to: status, atomically: true, encoding: .utf8)
                } catch {
                    try? "Widget checks failed: \(error)\n".write(to: status, atomically: true, encoding: .utf8)
                }
            }
        }
    }

    private enum Failure: Error { case check(String) }

    private static func check(_ passed: Bool, _ reason: String) throws {
        if !passed { throw Failure.check(reason) }
    }

    private static let now = Calendar.current.date(
        bySettingHour: 20, minute: 42, second: 0, of: Date()
    )!
    private static let nowMs = now.timeIntervalSince1970 * 1000
    private static let reading = nowMs - 60_000

    // Exercise the JSON boundary used by the React Native publisher.
    private static func fixture(_ locale: String, at now: Date) throws -> WidgetSnapshot {
        let nowMs = (now.timeIntervalSince1970 * 1000).rounded(.down)
        let reading = nowMs - 60_000
        let mgdl = [102, 107, 111, 115, 121, 126, 132, 136, 134, 131, 123, 117,
                    108, 103, 99, 95, 87, 83, 79, 76, 71, 68, 63, 65, 68,
                    71, 76, 85, 92, 97, 104, 116, 122, 129, 135, 143, 149]
        let history: [[String: Double]] = mgdl.enumerated().map { i, value in
            ["ts": reading - Double(mgdl.count - i - 1) * 300_000, "sgv": Double(value)]
        }
        let day = Calendar.current.startOfDay(for: now).timeIntervalSince1970 * 1000
        let points: [[String: Double]] = [
            ["ts": reading + 300_000, "sgv": 150],
            ["ts": reading + 600_000, "sgv": 152]
        ]
        let meals: [[String: Double]] = [
            ["ts": nowMs - 1_320_000, "carbs": 10],
            ["ts": nowMs - 4_320_000, "carbs": 40],
            ["ts": nowMs - 10_860_000, "carbs": 29.5]
        ]
        let daily: [String: Any] = [
            "startMs": day, "asOfMs": nowMs, "lowPercent": 13, "inRangePercent": 79,
            "highPercent": 8, "coveragePercent": 98, "bolus": 10.6, "basal": 10.9,
            "basalEstimated": true, "basalPartial": false
        ]
        var data: [String: Any] = [
            "version": 1, "generatedAtMs": nowMs, "locale": locale, "low": 70, "high": 140,
            "history": history, "trend": "→", "meals": meals, "daily": daily
        ]
        data["iob"] = ["ts": reading, "value": 0.8]
        data["cob"] = ["ts": reading, "value": 0.0]
        data["loop"] = ["sourceMs": reading, "glucoseMs": reading, "points": points] as [String: Any]
        guard let result = WidgetSnapshot.decode(try JSONSerialization.data(withJSONObject: data)) else {
            throw Failure.check("snapshot decoding")
        }
        return result
    }

    private static func verifyRanges() async throws {
        let defaults = UserDefaults.standard
        let key = SelectHoursIntent.key
        defaults.removeObject(forKey: key)
        defer { defaults.removeObject(forKey: key) }
        try check(SelectHoursIntent.selected == 3, "initial graph window")
        for hours in [1, 2, 3, 2, 2] {
            _ = try await SelectHoursIntent(hours: hours).perform()
            try check(SelectHoursIntent.selected == hours, "switch graph window")
        }
        _ = try await SelectHoursIntent(hours: 4).perform()
        try check(SelectHoursIntent.selected == 2, "ignore invalid graph windows")
    }

    private static func verifyEnvelope() throws {
        let source = WidgetSource(baseUrl: "https://example.invalid/nightscout",
                                  credential: "synthetic-widget-credential-for-simulator",
                                  scope: "synthetic-widget-scope-for-simulator",
                                  session: UUID().uuidString)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        var sample = try fixture("he", at: now)
        for count in [37, 196, 240] {
            // Exercise the full retention bound with reproducible clock jitter
            // and non-constant glucose values, including the last reading.
            let interval = 10_800_000 / (count - 1)
            sample.history = (0..<count).map { index in
                let distance = count - index - 1
                let jitter = (distance * distance * 137) % 12_001
                let ts = reading - Double(distance * interval + jitter)
                let value = distance == 0 ? 149 : 40 + (distance * 79) % 360
                return GlucosePoint(ts: ts, sgv: Double(value))
            }
            let envelope = WidgetEnvelope(source: source, id: UUID(), snapshot: sample)
            let bytes = try envelope.serialized()
            try check(!bytes.isEmpty && bytes.count <= 4096, "widget envelope size budget")
            guard let decoded = WidgetEnvelope.decode(bytes) else { throw Failure.check("widget envelope decode") }
            try check(decoded.id == envelope.id && decoded.source.matches(source) &&
                      decoded.source.session == source.session, "widget source and record identity")
            let expected = try encoder.encode(sample)
            let actual = try encoder.encode(decoded.snapshot)
            try check(expected == actual, "lossless widget snapshot including all measured points")
            var otherInstall = envelope
            otherInstall.installation = "prior-installation"
            let old = try otherInstall.serialized()
            try check(WidgetEnvelope.decode(old) == nil, "ignore previous installation")
            let incomplete = Data(bytes.prefix(bytes.count / 2))
            try check(WidgetEnvelope.decode(incomplete) == nil, "truncated widget envelope")
        }
        try check(WidgetEnvelope.decode(Data()) == nil &&
                  WidgetEnvelope.decode(Data("invalid".utf8)) == nil, "malformed widget envelope")
    }

    private static func verifyKeychain() throws {
        try check(WidgetStorage.clear(), "simulator Keychain entitlement")
        defer { _ = WidgetStorage.clear() }
        let sample = try fixture("en", at: now)
        let data = try JSONEncoder().encode(sample)
        let json = String(decoding: data, as: UTF8.self)
        let site = "https://example.invalid/nightscout"
        WidgetStorage.configure(site, credential: "synthetic", scope: "one", revision: 1)
        WidgetStorage.publish(json, revision: 1)
        guard let (first, source) = WidgetStorage.load(), source.scope == "one" else {
            throw Failure.check("Keychain publish and read")
        }
        try check(WidgetStorage.replace(first, with: data), "extension update")
        try check(!WidgetStorage.replace(first, with: data), "concurrent stale update")
        WidgetStorage.configure(site, credential: "synthetic", scope: "two", revision: 2)
        WidgetStorage.publish(json, revision: 1)
        try check(WidgetStorage.load() == nil, "ignore previous account publisher")
        WidgetStorage.publish(json, revision: 2)
        guard let (second, newSource) = WidgetStorage.load(), newSource.scope == "two" else {
            throw Failure.check("publish after profile change")
        }
        try check(WidgetStorage.clear() && !WidgetStorage.replace(second, with: data) &&
                  WidgetStorage.load() == nil, "logout during refresh")
    }

    private static func verify() throws {
        try verifyEnvelope()
        try verifyKeychain()
        let original = WidgetRecord(session: "first", payload: Data())
        let newer = WidgetRecord(session: "first", payload: Data())
        try check(original.canReplace(original, activeSession: "first"), "active refresh")
        try check(!original.canReplace(nil, activeSession: nil) &&
                  !original.canReplace(original, activeSession: "second") &&
                  !original.canReplace(newer, activeSession: "first"),
                  "logout, account switches and newer snapshots invalidate pending refreshes")

        var sample = try fixture("en", at: now)
        func entry(after seconds: Double) -> WidgetEntry {
            WidgetEntry(date: now.addingTimeInterval(seconds), snapshot: sample, hours: 3)
        }
        var short = sample
        short.history = Array(sample.history.dropLast().suffix(4))
        short.trend = "↓"
        short.loop = nil
        short.daily = nil
        short.dailyPending = true
        short.meals = nil
        short.retainHistory(from: sample)
        try check(short.history.count == sample.history.count && short.trend == sample.trend &&
                  short.loop?.glucoseMs == reading, "foreground resume keeps newer extension history")
        try check(short.meals?.count == 3 && short.daily?.asOfMs == nowMs, "preserve pending lanes")
        short.meals = []
        short.daily = nil
        short.high = 180
        short.retainHistory(from: sample)
        try check(short.meals?.isEmpty == true && short.daily == nil, "empty journal and changed range")
        let fresh = entry(after: 0)
        let disconnected = WidgetEntry(date: now, snapshot: nil, hours: 1)
        try check(fresh.url("day-graph").absoluteString == "shanidms22://widget/day-graph" &&
                  disconnected.url("day-graph").absoluteString == "shanidms22://widget/settings",
                  "linked graph and disconnected settings")
        try check(fresh.latest?.sgv == 149 && fresh.cob == 0 && fresh.iob == 0.8, "current observations")
        try check(fresh.forecast.map { $0.sgv } == [150, 152], "published Loop pair")
        let dates = fresh.timelineDates()
        try check(dates.first == now && dates.contains(now.addingTimeInterval(240)) &&
                  dates.contains(now.addingTimeInterval(840)) && dates == Set(dates).sorted(),
                  "publish ordered expiry entries before the next network reload")
        try check(entry(after: 240).forecast.isEmpty, "expired first prediction hides both")
        let expired = entry(after: 15 * 60)
        try check(expired.isStale && expired.iob == nil && expired.cob == nil, "stale metabolic data")
        try check(fresh.daily != nil && entry(after: 4 * 3600).daily == nil, "daily summary at midnight")
        var invalid = sample
        invalid.history.reverse()
        let outOfOrder = try JSONEncoder().encode(invalid)
        try check(WidgetSnapshot.decode(outOfOrder) == nil, "unordered CGM history")
        sample.historyStale = true
        try check(entry(after: 0).forecast.isEmpty, "failed refresh invalidates forecast")

        try check(WidgetRefresh.baseURL("https://example.org/ns") != nil, "Nightscout path prefix")
        for origin in ["http://example.org", "https://user@example.org", "https://example.org/?x=1"] {
            try check(WidgetRefresh.baseURL(origin) == nil, "unsafe Nightscout URL")
        }
        let latest: [String: Any] = ["date": nowMs, "sgv": 147, "direction": "Flat"]
        let status: [String: Any] = ["ts": nowMs, "loop": [
            "timestamp": nowMs, "iob": ["timestamp": nowMs, "iob": 0],
            "predicted": ["startDate": nowMs, "values": [147, 148, 149]] as [String: Any]
        ] as [String: Any]]
        let merged = WidgetRefresh.merge(sample, entries: [latest], statuses: [status], nowMs: nowMs)
        try check(merged?.history.last?.sgv == 147 && merged?.history.count == sample.history.count + 1,
                  "short refresh retains the full three-hour window")
        try check(merged?.loop?.points.map { $0.sgv } == [148, 149] && merged?.iob?.value == 0,
                  "read-only refresh parses Loop and zero IOB")
        let clock = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(now)
        let prediction: [String: Any] = ["startDate": clock, "values": [147, 148, 149]]
        let published: [String: Any] = ["timestamp": clock, "predicted": prediction]
        let recorded = WidgetRefresh.merge(sample, entries: [latest],
            statuses: [["created_at": clock, "loop": published]], nowMs: nowMs)
        try check(recorded?.loop?.glucoseMs == nowMs, "Nightscout ISO timestamp")
        let conflict: [String: Any] = ["date": nowMs, "sgv": 185]
        try check(WidgetRefresh.merge(sample, entries: [latest, conflict], statuses: [], nowMs: nowMs) == nil,
                  "conflicting measurements cannot replace previous data")
    }

    private static func render(to output: URL) throws {
        // SwiftUI timers read the real wall clock. Align the preview data to
        // it while retaining a fixed date for the expiry tests above.
        let instant = Date()
        func save(_ name: String, _ kind: WidgetKind, _ snapshot: WidgetSnapshot?,
                  hours: Int = 3, width: CGFloat = 338, height: CGFloat = 158,
                  date: Date? = nil) throws {
            let entry = WidgetEntry(date: date ?? instant, snapshot: snapshot, hours: hours)
            let view = ZStack {
                WidgetStyle.background
                WidgetSurface(entry: entry, kind: kind)
            }
            .frame(width: width, height: height)
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .environment(\.colorScheme, .dark)
            .environment(\.displayScale, 3)
            let renderer = ImageRenderer(content: view)
            renderer.scale = 3
            guard let image = renderer.uiImage, image.size == CGSize(width: width, height: height),
                  let data = image.pngData(), data.count > 4000 else { throw Failure.check(name) }
            try data.write(to: output.appending(path: "\(name).png"))
        }
        for locale in ["en", "he"] {
            let sample = try fixture(locale, at: instant)
            let entry = WidgetEntry(date: instant, snapshot: sample, hours: 3)
            let overview = VStack(spacing: 16) {
                ForEach([WidgetKind.summary, .graph, .meals], id: \.rawValue) { kind in
                    WidgetSurface(entry: entry, kind: kind)
                        .frame(width: 338, height: 158)
                        .background(WidgetStyle.background)
                        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                }
            }
            .padding(18)
            .background(Color(red: 0.035, green: 0.045, blue: 0.105))
            .environment(\.colorScheme, .dark)
            .environment(\.displayScale, 3)
            let renderer = ImageRenderer(content: overview)
            renderer.scale = 3
            guard let png = renderer.uiImage?.pngData() else { throw Failure.check("preview stack") }
            try png.write(to: output.appending(path: "ShaniDMS-iPhone-\(locale).png"))
            for hours in 1...3 {
                try save("graph-\(locale)-\(hours)h", .graph, sample, hours: hours)
            }
            try save("summary-\(locale)", .summary, sample)
            try save("summary-large-\(locale)", .summary, sample, height: 354)
            try save("summary-small-\(locale)", .summary, sample, width: 158)
            try save("meals-\(locale)", .meals, sample)
            try save("narrow-graph-\(locale)", .graph, sample, width: 292, height: 141)
            try save("narrow-summary-\(locale)", .summary, sample, width: 292, height: 141)
            try save("narrow-meals-\(locale)", .meals, sample, width: 292, height: 141)
        }
        try save("disconnected", .summary, nil)
        try save("stale-graph", .graph, fixture("en", at: instant.addingTimeInterval(-960)), date: instant)
    }
}
