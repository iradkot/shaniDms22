import SwiftUI
import WidgetKit

struct SummaryWidgetView: View {
    let entry: WidgetEntry
    private typealias Ink = WidgetStyle

    var body: some View {
        GeometryReader { box in
            let small = box.size.width < 230
            let large = box.size.height > 245 && !small
            let unit = min(box.size.width / (small ? 14 : 30), box.size.height / (large ? 25 : 14))
            let pad = unit * 1.17
            VStack(spacing: 0) {
                if small {
                    compact(unit)
                } else {
                    Link(destination: entry.url("day-graph")) {
                        HStack(spacing: unit) {
                            glucose(unit, large: large)
                            Rectangle().fill(Ink.line).frame(width: 0.8).padding(.vertical, unit * 0.45)
                            prediction(unit, large: large)
                        }
                    }
                    .frame(height: box.size.height * (large ? 0.29 : 0.30))
                    divider
                    Link(destination: entry.url("daily-overview")) {
                        VStack(spacing: 0) {
                            ranges(unit, large: large)
                                .frame(maxHeight: .infinity)
                            divider
                            insulin(unit, large: large)
                                .frame(height: box.size.height * (large ? 0.235 : 0.19))
                        }
                    }
                }
            }
            .font(.system(size: unit, weight: .medium))
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.72)
            .frame(width: box.size.width - 2 * pad, height: box.size.height - 1.6 * unit)
            .padding(.horizontal, pad)
            .padding(.vertical, unit * 0.8)
        }
    }

    private var divider: some View {
        Rectangle().fill(Ink.line).frame(height: 0.7)
    }

    private func glucose(_ u: CGFloat, large: Bool) -> some View {
        VStack(alignment: .leading, spacing: large ? 4 : 0) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(Ink.amount(entry.latest?.sgv))
                    .font(.system(size: u * (large ? 4.15 : 2.56), weight: .semibold, design: .rounded))
                Text(entry.trend).font(.system(size: u * 1.6, weight: .medium))
                Text("mg/dL").font(.system(size: u * 0.88)).foregroundStyle(Ink.muted)
            }
            .environment(\.layoutDirection, .leftToRight)
            Text(readingTime)
                .font(.system(size: u * 0.92))
                .foregroundStyle(entry.isStale ? Ink.amber : Ink.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var readingTime: String {
        guard let point = entry.latest else { return entry.text("Waiting for CGM", "ממתין למדידה") }
        let label = entry.isStale ? entry.text("Old CGM", "מדידה ישנה") : "CGM"
        return label + " · " + Ink.clock(point.ts)
    }

    private func prediction(_ u: CGFloat, large: Bool) -> some View {
        VStack(spacing: large ? 6 : 0) {
            Text(entry.text("Loop forecast", "תחזית Loop"))
                .font(.system(size: u * (large ? 1.1 : 0.86), weight: .medium))
            if entry.forecast.count == 2 {
                HStack(spacing: u * 0.8) {
                    ForEach(entry.forecast, id: \.ts) { point in
                        VStack(spacing: 0) {
                            Text(Ink.amount(point.sgv))
                                .font(.system(size: u * (large ? 2.3 : 1.49), weight: .semibold))
                            Text(Ink.clock(point.ts))
                                .font(.system(size: u * (large ? 1.1 : 0.86))).foregroundStyle(Ink.muted)
                        }
                    }
                }.environment(\.layoutDirection, .leftToRight)
            } else {
                Text(entry.text("Unavailable", "אין תחזית זמינה"))
                    .foregroundStyle(Ink.muted)
            }
        }
        .foregroundStyle(Ink.purple).frame(maxWidth: .infinity)
    }

    private func ranges(_ u: CGFloat, large: Bool) -> some View {
        let day = entry.daily
        let range = entry.snapshot.map { "\(Ink.amount($0.low))–\(Ink.amount($0.high))" } ?? ""
        return VStack(spacing: large ? u * 0.85 : u * 0.32) {
            HStack(spacing: 5) {
                Text(entry.text("Today", "היום")).fontWeight(.semibold)
                if let day {
                    Text("00:00–" + Ink.clock(day.asOfMs)).foregroundStyle(Ink.muted)
                }
                Spacer(minLength: 2)
                if let coverage = day?.coveragePercent {
                    Text(percent(coverage) + entry.text(" CGM coverage", " כיסוי CGM")).foregroundStyle(Ink.muted)
                }
            }.font(.system(size: u * (large ? 1.08 : 0.92)))
            bar.frame(height: u * (large ? 0.9 : 0.56))
            HStack(spacing: 0) {
                rangeItem(day?.lowPercent, entry.text("Low", "נמוך"), Ink.red, large: large, unit: u)
                Spacer(minLength: 4)
                rangeItem(day?.inRangePercent, entry.text("In range", "בטווח") + " · \u{200E}" + range,
                          Ink.green, large: large, unit: u)
                Spacer(minLength: 4)
                rangeItem(day?.highPercent, entry.text("High", "גבוה"), Ink.amber, large: large, unit: u)
            }
        }
    }

    private func percent(_ value: Double?) -> String {
        value.map { String(format: "%.0f%%", $0) } ?? "—"
    }

    @ViewBuilder private func rangeItem(_ value: Double?, _ label: String, _ color: Color,
                                        large: Bool, unit: CGFloat) -> some View {
        let number = Text(percent(value)).foregroundStyle(color)
            .font(.system(size: unit * (large ? 2.2 : 1.27), weight: .semibold))
        let name = Text(label).font(.system(size: unit * (large ? 1.02 : 0.84))).foregroundStyle(Ink.muted)
        if large {
            VStack(spacing: 2) { number; name }
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 3) { number; name }
        }
    }

    private var bar: some View {
        GeometryReader { box in
            if let day = entry.daily, let low = day.lowPercent, let mid = day.inRangePercent,
               let high = day.highPercent, min(low, mid, high) >= 0, low + mid + high > 0 {
                let scale = box.size.width / (low + mid + high)
                HStack(spacing: 0) {
                    Ink.red.frame(width: low * scale)
                    Ink.green.frame(width: mid * scale)
                    Ink.amber.frame(width: high * scale)
                }
            } else { Ink.line }
        }
        .clipShape(Capsule())
        .accessibilityHidden(true)
    }

    private func insulin(_ u: CGFloat, large: Bool) -> some View {
        let day = entry.daily
        let suffix = day?.basalPartial == true ? entry.text("Partial", "חלקי") :
            day?.basalEstimated == true ? entry.text("Est.", "הערכה") : ""
        return HStack(spacing: u) {
            insulinItem(entry.text("Bolus", "בולוס"), day?.bolus, "", u, large)
            Rectangle().fill(Ink.line).frame(width: 0.8).padding(.vertical, u * 0.4)
            insulinItem(entry.text("Basal", "בזאלי"), day?.basal, suffix, u, large)
        }
    }

    private func insulinItem(_ label: String, _ value: Double?, _ suffix: String,
                             _ unit: CGFloat, _ large: Bool) -> some View {
        let amount = Ink.amount(value) + (value == nil ? "" : " U")
        return VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(label).foregroundStyle(Ink.muted)
                if !large { Text(amount).fontWeight(.semibold) }
                if !suffix.isEmpty { Text(suffix).foregroundStyle(Ink.amber) }
            }
            if large {
                Text(amount).font(.system(size: unit * 2, weight: .semibold, design: .rounded))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func compact(_ unit: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: unit * 0.4) {
            glucose(unit, large: false)
            divider
            HStack {
                Text(percent(entry.daily?.inRangePercent)).foregroundStyle(Ink.green)
                    .font(.system(size: unit * 1.8, weight: .semibold))
                Text(entry.text("In range", "בטווח"))
            }
            bar.frame(height: unit * 0.6)
            Text(entry.daily.map { entry.text("Today · ", "היום · ") + Ink.clock($0.asOfMs) } ?? "—")
                .foregroundStyle(Ink.muted)
        }
    }
}
