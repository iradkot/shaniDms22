import Foundation
import WidgetKit

// Wire format in iosWidgetSnapshot.ts. All clocks are milliseconds since epoch.
struct GlucosePoint: Codable {
    let ts: Double
    let sgv: Double
}

struct WidgetMetric: Codable {
    let ts: Double
    let value: Double
}

struct LoopForecast: Codable {
    let sourceMs: Double
    let glucoseMs: Double
    let points: [GlucosePoint]
}

struct DailySummary: Codable {
    let startMs: Double
    let asOfMs: Double
    let lowPercent: Double?
    let inRangePercent: Double?
    let highPercent: Double?
    let coveragePercent: Double?
    let bolus: Double?
    let basal: Double?
    let basalEstimated: Bool?
    let basalPartial: Bool?
}

struct WidgetMeal: Codable {
    let ts: Double
    let carbs: Double
}

struct WidgetSnapshot: Codable {
    var version: Int
    var generatedAtMs: Double
    var locale: String
    var low: Double
    var high: Double
    var history: [GlucosePoint]
    var historyStale: Bool?
    var trend: String?
    var iob: WidgetMetric?
    var cob: WidgetMetric?
    var loop: LoopForecast?
    var daily: DailySummary?
    var dailyPending: Bool?
    var meals: [WidgetMeal]?

    // A foreground resume can first emit a short cached response. Keep newer
    // readings already fetched by WidgetKit, but only within the same session.
    mutating func retainHistory(from previous: Self) {
        guard previous.generatedAtMs <= generatedAtMs else { return }
        // Loading is different from a successful empty journal or a failed
        // daily calculation. Never restore yesterday or a different range.
        if meals == nil { meals = previous.meals?.filter { generatedAtMs - $0.ts < 86_400_000 } }
        let dayStart = Calendar.current.startOfDay(for: Date(timeIntervalSince1970: generatedAtMs / 1000))
        if dailyPending == true, daily == nil, low == previous.low, high == previous.high,
           previous.daily?.startMs == (dayStart.timeIntervalSince1970 * 1000).rounded() {
            daily = previous.daily
        }
        let cutoff = generatedAtMs - 195 * 60_000
        if let newer = previous.history.last, newer.ts >= cutoff, newer.ts > (history.last?.ts ?? 0) {
            trend = previous.trend
            historyStale = previous.historyStale
            loop = previous.loop
            if (previous.iob?.ts ?? 0) > (iob?.ts ?? 0) { iob = previous.iob }
            if (previous.cob?.ts ?? 0) > (cob?.ts ?? 0) { cob = previous.cob }
        }
        let present = Set(history.map { $0.ts })
        history += previous.history.filter { $0.ts >= cutoff && !present.contains($0.ts) }
        history = Array(history.sorted { $0.ts < $1.ts }.suffix(240))
    }

    static func decode(_ data: Data) -> Self? {
        guard let value = try? JSONDecoder().decode(Self.self, from: data),
              value.version == 1, value.generatedAtMs > 0, value.low > 0,
              value.low < value.high, value.high <= 600, value.history.count <= 240,
              value.history.allSatisfy({ $0.ts > 0 && $0.ts <= value.generatedAtMs && (20...600).contains($0.sgv) }),
              zip(value.history, value.history.dropFirst()).allSatisfy({ $0.ts < $1.ts }) else { return nil }
        return value
    }
}

struct WidgetEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
    let hours: Int
    private var now: Double { (date.timeIntervalSince1970 * 1000).rounded() }
    private static let expiry = 900_000.0

    private func fresh(_ ts: Double) -> Bool {
        ts > 0 && ts <= now && now - ts < Self.expiry
    }

    var history: [GlucosePoint] {
        guard let snapshot, snapshot.generatedAtMs <= now,
              let last = snapshot.history.last, last.ts <= now, now - last.ts < 86_400_000 else { return [] }
        return snapshot.history
    }
    var latest: GlucosePoint? { history.last }
    var isStale: Bool { snapshot?.historyStale == true || !fresh(latest?.ts ?? 0) }
    var trend: String { isStale ? "" : (snapshot?.trend ?? "") }

    private func value(_ metric: WidgetMetric?, in range: ClosedRange<Double>) -> Double? {
        guard let metric, fresh(metric.ts), range.contains(metric.value) else { return nil }
        return metric.value
    }

    var iob: Double? { value(snapshot?.iob, in: -100...100) }
    var cob: Double? { value(snapshot?.cob, in: 0...1000) }

    var forecast: [GlucosePoint] {
        guard !isStale, let last = latest, (39...400).contains(last.sgv),
              let loop = snapshot?.loop, fresh(loop.sourceMs), last.ts == loop.glucoseMs,
              loop.points.count == 2, abs(loop.points[0].ts - last.ts - 300_000) <= 60_000,
              loop.points[1].ts == loop.points[0].ts + 300_000,
              loop.points.allSatisfy({ $0.ts > now && (10...1000).contains($0.sgv) }) else { return [] }
        return loop.points
    }

    var daily: DailySummary? {
        guard let day = snapshot?.daily,
              day.startMs == (Calendar.current.startOfDay(for: date).timeIntervalSince1970 * 1000).rounded(),
              day.asOfMs > day.startMs, day.asOfMs <= now else { return nil }
        return day
    }

    var meals: [WidgetMeal]? {
        snapshot?.meals?.filter { $0.ts <= now && now - $0.ts < 86_400_000 && $0.carbs > 0 }
            .sorted { $0.ts > $1.ts }
    }

    // Schedule expiry independently of the next network attempt. WidgetKit
    // controls the actual reload cadence and may defer a requested refresh.
    func timelineDates() -> [Date] {
        let clocks = [latest?.ts, snapshot?.iob?.ts, snapshot?.cob?.ts, snapshot?.loop?.sourceMs]
        var times = clocks.compactMap { $0 }.map { $0 + Self.expiry }
        if let first = forecast.first { times.append(first.ts) }
        if let last = latest { times.append(last.ts + 86_400_000) }
        times += (meals ?? []).map { $0.ts + 86_400_000 }
        if let tomorrow = Calendar.current.dateInterval(of: .day, for: date)?.end {
            times.append(tomorrow.timeIntervalSince1970 * 1000)
        }
        return [date] + Set(times.filter { $0 > now }).sorted().map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}
