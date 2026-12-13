import Foundation

// Never forward the Nightscout credential, including on same-host redirects.
private final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest,
                  completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

/// Read-only refresh for times when the React Native host isn't running.
/// The caller owns the account check before publishing a response.
enum WidgetRefresh {
  private static let step: Double = 300_000
  // Same retention as widgetHistory in iosWidgetSnapshot.ts. The visible
  // three-hour interval ends at the last reading, not the refresh clock.
  private static let retention: Double = (3 * 60 + 15) * 60_000
  private static let trends = [
    "DoubleUp": "⇈", "SingleUp": "↑", "FortyFiveUp": "↗", "Flat": "→",
    "FortyFiveDown": "↘", "SingleDown": "↓", "DoubleDown": "⇊"
  ]

  static func baseURL(_ raw: String) -> URL? {
    guard let url = URL(string: raw, encodingInvalidCharacters: false),
          let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
          parts.scheme?.lowercased() == "https", parts.host?.isEmpty == false,
          parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
          !parts.path.contains("\\"), !parts.path.split(separator: "/").contains(".."),
          (1...65535).contains(parts.port ?? 443) else { return nil }
    return url
  }

  static func fetch(_ snapshot: WidgetSnapshot, source: WidgetSource) async -> WidgetSnapshot? {
    guard let base = baseURL(source.baseUrl), !source.credential.isEmpty,
          source.credential.utf8.allSatisfy({ (33...126).contains($0) }) else { return nil }
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 5
    config.timeoutIntervalForResource = 8
    let session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }

    // Include 1-minute sensors as well as 5-minute CGM readings.
    async let glucose = read("entries.json", count: 200, from: base, source: source, session: session)
    async let status = read("devicestatus.json", count: 12, from: base, source: source, session: session)
    let (entries, statuses) = await (glucose, status)
    guard !Task.isCancelled, let entries else { return nil }
    return merge(snapshot, entries: entries, statuses: statuses ?? [],
                 nowMs: (Date().timeIntervalSince1970 * 1000).rounded(.down))
  }

  private static func read(_ endpoint: String, count: Int, from base: URL,
                           source: WidgetSource, session: URLSession) async -> [[String: Any]]? {
    let url = base.appending(path: "api/v1/\(endpoint)")
      .appending(queryItems: [URLQueryItem(name: "count", value: String(count))])
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue(source.credential, forHTTPHeaderField: "api-secret")
    do {
      let (bytes, response) = try await session.bytes(for: request)
      let maxBytes = 1024 * 1024
      guard let http = response as? HTTPURLResponse, http.statusCode == 200,
            http.expectedContentLength <= Int64(maxBytes) else { return nil }
      var body = Data()
      for try await byte in bytes {
        guard body.count < maxBytes else { return nil }
        body.append(byte)
      }
      guard let array = try JSONSerialization.jsonObject(with: body) as? [Any] else { return nil }
      return array.prefix(count).compactMap { $0 as? [String: Any] }
    } catch {
      return nil
    }
  }

  /// Preserve the longer history on short reads and keep daily and meal cutoffs untouched.
  static func merge(_ snapshot: WidgetSnapshot, entries: [[String: Any]],
                    statuses: [[String: Any]], nowMs: Double) -> WidgetSnapshot? {
    var incoming = [Double: GlucosePoint]()
    var conflicts = Set<Double>()
    var latest: GlucosePoint?
    var trend: String?
    for row in entries {
      guard let ts = timestamp(row["date"]), ts <= nowMs, nowMs - ts <= retention,
            let sgv = number(row["sgv"]), (20...600).contains(sgv) else { continue }
      if let other = incoming[ts], other.sgv != sgv.rounded() { conflicts.insert(ts) }
      let point = GlucosePoint(ts: ts, sgv: sgv.rounded())
      incoming[ts] = point
      if ts > (latest?.ts ?? 0) {
        latest = point
        trend = (row["direction"] as? String).flatMap { trends[$0] }
      }
    }
    guard let latest, !conflicts.contains(latest.ts),
          latest.ts >= (snapshot.history.last?.ts ?? 0) else { return nil }
    for point in snapshot.history where point.ts >= nowMs - retention && point.ts < latest.ts {
      if incoming[point.ts] == nil { incoming[point.ts] = point }
    }
    for ts in conflicts { incoming.removeValue(forKey: ts) }

    var result = snapshot
    result.history = Array(incoming.values.sorted { $0.ts < $1.ts }.suffix(240))
    result.historyStale = false
    result.trend = trend
    result.generatedAtMs = nowMs
    result.iob = load("iob", statuses: statuses, nowMs: nowMs)
    result.cob = load("cob", statuses: statuses, nowMs: nowMs)
    result.loop = publishedLoop(statuses, latest: latest, nowMs: nowMs)
    return result
  }

  private static func number(_ raw: Any?) -> Double? {
    if let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
       n.doubleValue.isFinite { return n.doubleValue }
    if let text = raw as? String, let n = Double(text), n.isFinite { return n }
    return nil
  }

  private static func timestamp(_ raw: Any?) -> Double? {
    if let n = number(raw), n > 0, n.rounded() == n { return n }
    guard let text = raw as? String, text.contains("T") else { return nil }
    let style = Date.ISO8601FormatStyle(includingFractionalSeconds: text.contains("."))
    guard let date = try? style.parse(text) else { return nil }
    return (date.timeIntervalSince1970 * 1000).rounded()
  }

  private static func fresh(_ ts: Double, _ nowMs: Double) -> Bool {
    ts > 0 && ts <= nowMs && nowMs - ts < 15 * 60_000
  }

  // Mirror currentData/snapshot.ts. A newer explicit unknown supersedes an
  // earlier value, and zero and signed IOB are real observations.
  private static func load(_ kind: String, statuses: [[String: Any]], nowMs: Double) -> WidgetMetric? {
    var clock: Double = 0
    var metric: WidgetMetric?
    let timeKey = "\(kind)TimestampMs"
    let valueKey = kind == "iob" ? "iobUnits" : "cobGrams"
    for outer in statuses {
      let direct = outer[timeKey] != nil
      let row = direct ? outer : (outer["forecastStatus"] as? [String: Any] ?? outer)
      let loop = row["loop"] as? [String: Any]
      let openaps = row["openaps"] as? [String: Any]
      let payload: [String: Any]? = direct ? nil :
        (loop?[kind] as? [String: Any] ??
         openaps?[kind == "iob" ? "iob" : "meal"] as? [String: Any] ??
         openaps?[kind] as? [String: Any])
      let source = payload ?? row
      guard let ts = timestamp(source[payload == nil ? timeKey : "timestamp"]),
            ts >= clock, fresh(ts, nowMs) else { continue }
      clock = ts
      metric = nil
      if let value = number(source[payload == nil ? valueKey : kind]),
         kind == "iob" ? abs(value) <= 100 : (0...1000).contains(value) {
        metric = WidgetMetric(ts: ts, value: value)
      }
    }
    return metric
  }

  // Index zero is the published start, never the first future measurement.
  // Select by calculation time and expire using the oldest source clock.
  private static func publishedLoop(_ rows: [[String: Any]], latest: GlucosePoint,
                                    nowMs: Double) -> LoopForecast? {
    guard (39...400).contains(latest.sgv), fresh(latest.ts, nowMs) else { return nil }
    var newest: Double = 0
    var result: LoopForecast?
    for outer in rows {
      let row = outer["forecastStatus"] as? [String: Any] ?? outer
      let loop = row["loop"] as? [String: Any]
      guard let upload = timestamp(row["ts"] ?? row["created_at"] ?? row["mills"]),
            let clock = timestamp(loop?["timestamp"] ?? row["loopTimestampMs"]),
            clock > newest, fresh(clock, nowMs), fresh(upload, nowMs),
            let prediction = (loop?["predicted"] ?? row["loopPrediction"]) as? [String: Any],
            let start = timestamp(prediction["startDate"] ?? prediction["startMs"]),
            fresh(start, nowMs), abs(start - latest.ts) <= 60_000, start + step > nowMs,
            let raw = prediction["values"] as? [Any], (3...289).contains(raw.count) else { continue }
      let values = raw.compactMap { value -> Double? in
        guard value is NSNumber, let n = number(value), abs(n) <= 1000 else { return nil }
        return n
      }
      guard values.count == raw.count, values.prefix(3).allSatisfy({ $0 >= 10 }) else { continue }
      newest = clock
      result = LoopForecast(sourceMs: min(upload, clock, start), glucoseMs: latest.ts,
                            points: [GlucosePoint(ts: start + step, sgv: values[1].rounded()),
                                     GlucosePoint(ts: start + 2 * step, sgv: values[2].rounded())])
    }
    return result
  }
}
