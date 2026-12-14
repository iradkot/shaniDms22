import AppIntents
import SwiftUI
import WidgetKit

private typealias Ink = WidgetStyle
private let darkInk = Color(red: 0.04, green: 0.12, blue: 0.18)

struct GraphWidgetView: View {
  let entry: WidgetEntry
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    GeometryReader { box in
      let width = box.size.width
      let height = box.size.height
      let footer = min(46, max(38, height * 0.27))
      let font = min(width / 29, height / 13)
      VStack(spacing: 0) {
        Group {
          if let snapshot = entry.snapshot, let current = entry.latest {
            GlucosePlot(entry: entry, snapshot: snapshot, current: current,
                        size: CGSize(width: width, height: height - footer), font: font)
          } else {
            Text(entry.text("Waiting for data", "ממתין לנתונים")).foregroundStyle(Ink.muted)
          }
        }
        .frame(width: width, height: height - footer)
        HStack(spacing: 6) {
          ranges(width: width * 0.40, height: footer - 10)
          Spacer(minLength: 0)
          forecast(font: font)
        }
        .frame(width: width * 0.92, height: footer)
        .overlay(alignment: .top) { Rectangle().fill(Ink.line).frame(height: 0.7) }
      }
      .font(.system(size: font, weight: .medium))
      .monospacedDigit()
      .foregroundStyle(Ink.primary)
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.24), value: entry.hours)
    }
  }

  private func ranges(width: CGFloat, height: CGFloat) -> some View {
    let step = width / 3
    return ZStack(alignment: .leading) {
      Capsule().fill(Ink.green.opacity(mode == .fullColor ? 1 : 0.34))
        .frame(width: step - 3, height: height - 4)
        .offset(x: step * CGFloat(entry.hours - 1) + 1.5)
      HStack(spacing: 0) {
        ForEach(1...3, id: \.self) { hour in
          let selected = entry.hours == hour
          Button(intent: SelectHoursIntent(hours: hour)) {
            Text(entry.text("\(hour)h", "\(hour) ש׳"))
              .font(.system(size: height * 0.43, weight: .semibold))
              .foregroundStyle(selected && mode == .fullColor ? darkInk : Ink.primary)
              .frame(width: step, height: height + 8)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel(entry.text(hour == 1 ? "1 hour" : "\(hour) hours",
                                         ["שעה", "שעתיים", "שלוש שעות"][hour - 1]))
          .accessibilityAddTraits(selected ? .isSelected : [])
        }
      }
    }
    .frame(width: width, height: height)
    .background(Capsule().fill(Ink.primary.opacity(0.08)).stroke(Ink.line, lineWidth: 1))
  }

  @ViewBuilder private func forecast(font: CGFloat) -> some View {
    if let current = entry.latest, entry.forecast.count == 2 {
      let aligned = floor((entry.forecast[0].ts - 300_000) / 60_000) == floor(current.ts / 60_000)
      HStack(spacing: 7) {
        Text(entry.text("Loop\nforecast", "תחזית\nLoop"))
          .multilineTextAlignment(.trailing).lineLimit(2)
        ForEach(entry.forecast, id: \.ts) { point in
          let offset = point.ts == entry.forecast[0].ts ? 5 : 10
          VStack(spacing: 0) {
            Text(String(format: "%.0f", point.sgv))
              .font(.system(size: font * 1.43, weight: .semibold))
            Text(aligned ? entry.text("+\(offset)m", "\u{200E}+\(offset) דק׳") : Ink.clock(point.ts))
          }
          .lineLimit(1)
        }
      }
      .foregroundStyle(Ink.purple)
      .minimumScaleFactor(0.79)
      .accessibilityElement(children: .combine)
    } else {
      Text(entry.isStale && entry.latest != nil
           ? entry.text("Old CGM", "מדידה ישנה") : entry.text("No Loop forecast", "אין תחזית Loop"))
        .foregroundStyle(Ink.muted).lineLimit(1).minimumScaleFactor(0.78)
    }
  }
}

private struct GlucosePlot: View {
  let entry: WidgetEntry
  let snapshot: WidgetSnapshot
  let current: GlucosePoint
  let size: CGSize
  let font: CGFloat
  @Environment(\.widgetRenderingMode) private var mode

  // Keep the axis anchored to the measured clock, even if WidgetKit delays a refresh.
  private var start: Double { current.ts - Double(entry.hours) * 3_600_000 }
  private var end: Double { entry.forecast.last?.ts ?? current.ts }
  private var left: CGFloat { font * 2.32 }
  private var right: CGFloat { size.width * 0.95 }
  private var top: CGFloat { size.height * 0.39 }
  private var bottom: CGFloat { size.height * 0.79 }
  private var badge: Color { entry.isStale ? Ink.muted : entry.glucoseColor(current.sgv) }
  private func x(_ ts: Double) -> CGFloat { left + CGFloat((ts - start) / (end - start)) * (right - left) }

  var body: some View {
    let points = entry.history.filter { $0.ts >= start && $0.ts < current.ts } + [current]
    let values = (points + entry.forecast).map(\.sgv) + [snapshot.low, snapshot.high]
    let minimum = values.min() ?? snapshot.low
    let maximum = values.max() ?? snapshot.high
    let spread = max(60, maximum - minimum)
    let center = (minimum + maximum) / 2
    let y: (Double) -> CGFloat = { value in
      (top + bottom) / 2 - CGFloat((value - center) / spread) * (bottom - top)
    }
    ZStack(alignment: .topLeading) {
      grid(low: y(snapshot.low), high: y(snapshot.high)).accessibilityHidden(true)
      trace(points: points, y: y).accessibilityHidden(true)
      header
    }
    .frame(width: size.width, height: size.height, alignment: .topLeading)
  }

  private var header: some View {
    let chipWidth = size.width * 0.235
    let chipHeight = size.height * 0.25
    let origin = min(x(current.ts) - chipWidth * 0.74, right - chipWidth + 3)
    let trend = entry.isStale ? "" : entry.trend
    let value = String(format: "%.0f", current.sgv)
    let measuredAt = Date(timeIntervalSince1970: current.ts / 1000)
    return ZStack(alignment: .topLeading) {
      HStack(spacing: font * 0.85) {
        metric("IOB", entry.iob, "%.1f U", Ink.sky)
        metric("COB", entry.cob, "%.0f g", Ink.amber)
        HStack(spacing: 3) {
          Text(measuredAt, style: .timer).multilineTextAlignment(.trailing)
          Text(entry.text("ago", "לפני"))
        }
        .foregroundStyle(Ink.muted)
        .accessibilityElement(children: .combine)
      }
      .lineLimit(1).minimumScaleFactor(0.78)
      .frame(width: origin - size.width * 0.063, height: chipHeight, alignment: .leading)
      .padding(.leading, size.width * 0.046)
      Text("\(value) \(trend)").lineLimit(1).minimumScaleFactor(0.72)
        .font(.system(size: chipHeight * 0.75, weight: .semibold))
        .foregroundStyle(mode == .fullColor ? darkInk : Ink.primary)
        .frame(width: chipWidth, height: chipHeight)
        .background(RoundedRectangle(cornerRadius: 9).fill(badge.opacity(mode == .fullColor ? 1 : 0.25)))
        .offset(x: origin)
        .accessibilityLabel("\(value) mg/dL \(trend), \(Ink.clock(current.ts))")
      if !entry.forecast.isEmpty && mode == .fullColor {
        Path { path in
          let tip = x(current.ts)
          path.move(to: CGPoint(x: tip - 4.5, y: chipHeight - 1))
          path.addLine(to: CGPoint(x: tip, y: chipHeight + 4))
          path.addLine(to: CGPoint(x: tip + 4.5, y: chipHeight - 1))
          path.closeSubpath()
        }
        .fill(badge)
      }
    }
    .padding(.top, size.height * 0.066)
  }

  private func metric(_ label: String, _ value: Double?, _ format: String, _ tint: Color) -> some View {
    HStack(spacing: 3) {
      Text(label).foregroundStyle(tint)
      Text(value.map { String(format: format, $0) } ?? "—")
    }
    .accessibilityElement(children: .combine)
  }

  private func grid(low: CGFloat, high: CGFloat) -> some View {
    let latest = x(current.ts)
    let ticks = entry.hours == 3 ? 3 : 2
    let baseline = size.height * 0.90
    let highLabel = min(high, bottom - font)
    return ZStack(alignment: .topLeading) {
      Rectangle().fill(Ink.green.opacity(0.09))
        .overlay(Rectangle().stroke(Ink.green.opacity(0.27), lineWidth: 0.75))
        .frame(width: right - left, height: low - high).offset(x: left, y: high)
      if !entry.forecast.isEmpty {
        Rectangle().fill(Ink.purple.opacity(0.13))
          .frame(width: right - latest, height: bottom - top + 6).offset(x: latest, y: top - 3)
      }
      Text(String(format: "%.0f", snapshot.high)).frame(width: left - 3, alignment: .trailing)
        .position(x: (left - 3) / 2, y: highLabel)
      Text(String(format: "%.0f", snapshot.low)).frame(width: left - 3, alignment: .trailing)
        .position(x: (left - 3) / 2, y: max(low, highLabel + font))
      ForEach(0..<ticks, id: \.self) { index in
        let marker = left + (latest - left) * CGFloat(index) / CGFloat(ticks)
        let minutes = entry.hours * 60 * (ticks - index) / ticks
        if index > 0 {
          Rectangle().fill(Ink.line).frame(width: 0.6, height: bottom - top + 6)
            .position(x: marker, y: (top + bottom) / 2)
        }
        Text(minutes % 60 == 0 ? "−\(minutes / 60)h" : "−\(minutes)m")
          .position(x: marker + (index == 0 ? font : 0), y: baseline)
      }
      Text(Ink.clock(current.ts)).foregroundStyle(Ink.primary)
        .position(x: latest - font * 1.42, y: baseline)
      if right - latest >= 3.1 * font {
        Text(Ink.clock(end)).foregroundStyle(Ink.purple)
          .position(x: right - font * 1.42, y: baseline)
      }
    }
    .font(.system(size: font * 0.91))
    .foregroundStyle(Ink.muted)
  }

  private func trace(points: [GlucosePoint], y: @escaping (Double) -> CGFloat) -> some View {
    let step = x(start + 300_000) - left
    let diameter = min(font * 0.47, step * 0.6)
    let latest = min(font * 0.8, step * 0.93)
    let pairs = Array(zip(points, points.dropFirst()))
    return ZStack(alignment: .topLeading) {
      // Stable timestamp identities let SwiftUI zoom the measured dots between ranges.
      // Never draw through a gap of more than ten minutes.
      ForEach(pairs, id: \.0.ts) { a, b in
        let dx = x(b.ts) - x(a.ts)
        let dy = y(b.sgv) - y(a.sgv)
        let color = entry.glucoseColor(a.sgv)
        if b.ts - a.ts <= 600_000 {
          Capsule().fill(LinearGradient(colors: [color, entry.glucoseColor(b.sgv)],
                                        startPoint: .leading, endPoint: .trailing))
            .frame(width: hypot(dx, dy), height: 1.65)
            .rotationEffect(.radians(atan2(dy, dx)))
            .position(x: x(a.ts) + dx / 2, y: y(a.sgv) + dy / 2)
        }
        let dot = max(1.2, min(diameter, dx * 0.68))
        Circle().fill(color).stroke(darkInk, lineWidth: 0.55)
          .frame(width: dot, height: dot).position(x: x(a.ts), y: y(a.sgv))
      }
      if !entry.forecast.isEmpty {
        Path { path in
          path.move(to: CGPoint(x: x(current.ts), y: y(current.sgv)))
          for point in entry.forecast {
            path.addLine(to: CGPoint(x: x(point.ts), y: y(point.sgv)))
          }
        }
        .stroke(Ink.purple, style: StrokeStyle(lineWidth: 1.6, dash: [step * 0.15, step * 0.13]))
        ForEach(entry.forecast, id: \.ts) { point in
          Circle().fill(darkInk).stroke(Ink.purple, lineWidth: 1.45)
            .frame(width: diameter, height: diameter).position(x: x(point.ts), y: y(point.sgv))
        }
      }
      Circle().fill(badge).stroke(.white, lineWidth: 1.4)
        .frame(width: latest, height: latest)
        .background(Circle().fill(badge.opacity(0.21)).padding(-3))
        .position(x: x(current.ts), y: y(current.sgv))
    }
  }
}
