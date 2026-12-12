package com.shanidms22.glucose

import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.roundToInt

internal const val MIN_LOOP_FORECAST_GLUCOSE_MG_DL = 10

internal data class WidgetEntryPoint(val ts: Long, val sgv: Int, val direction: String?)

internal data class WidgetLatestBg(val sgv: Int, val date: Long, val trend: String)

internal data class WidgetLoadData(
  val iob: Double?,
  val cob: Double?,
  val iobTimestampMs: Long?,
  val cobTimestampMs: Long?,
  val loopForecast: WidgetForecastSeries?,
)

internal fun fetchWidgetJsonArray(url: String, secret: String?): JSONArray? {
  val conn = (URL(url).openConnection() as HttpURLConnection).apply {
    requestMethod = "GET"
    connectTimeout = 7000
    readTimeout = 7000
    setRequestProperty("Content-Type", "application/json")
    if (!secret.isNullOrBlank()) {
      setRequestProperty("api-secret", secret)
    }
  }

  return conn.useConnection { c ->
    val code = c.responseCode
    if (code !in 200..299) return@useConnection null
    val body = c.inputStream.bufferedReader().use { it.readText() }
    JSONArray(body)
  }
}

internal fun parseValidWidgetEntries(arr: JSONArray?): List<WidgetEntryPoint> {
  if (arr == null) return emptyList()
  val out = mutableListOf<WidgetEntryPoint>()
  for (i in 0 until arr.length()) {
    val row = arr.optJSONObject(i) ?: continue
    val sgv = row.optInt("sgv", Int.MIN_VALUE)
    if (sgv == Int.MIN_VALUE || sgv <= 0) continue
    val ts = row.optLong("date", 0L)
    if (ts <= 0L) continue
    out.add(WidgetEntryPoint(ts = ts, sgv = sgv, direction = row.optString("direction", "")))
  }
  return out
}

internal fun newestWidgetEntry(arr: JSONArray?, nowMs: Long = System.currentTimeMillis()): WidgetEntryPoint? =
  parseValidWidgetEntries(arr).filter { it.ts <= nowMs }.maxByOrNull { it.ts }

internal fun latestWidgetBgFromEntries(arr: JSONArray?, nowMs: Long = System.currentTimeMillis()): WidgetLatestBg? {
  val latest = newestWidgetEntry(arr, nowMs) ?: return null
  return WidgetLatestBg(sgv = latest.sgv, date = latest.ts, trend = widgetDirectionToSymbol(latest.direction))
}

internal fun widgetEntriesToSparkline(arr: JSONArray?, hours: Int): IntArray? {
  val entries = parseValidWidgetEntries(arr)
  if (entries.size < 2) return null

  val values = entries
    .filter { it.ts >= widgetWindowStartMs(entries, hours) }
    .sortedBy { it.ts }
    .map { it.sgv }

  return if (values.size >= 2) values.toIntArray() else null
}

internal fun calculateWidgetTir(arr: JSONArray?, hours: Int, low: Int, high: Int): Int? {
  val entries = parseValidWidgetEntries(arr)
  if (entries.isEmpty()) return null

  val values = entries
    .filter { it.ts >= widgetWindowStartMs(entries, hours) }
    .map { it.sgv }
  if (values.isEmpty()) return null

  val inRange = values.count { it >= low && it <= high }
  return ((inRange.toDouble() / values.size.toDouble()) * 100.0).roundToInt()
}

internal fun fetchLatestWidgetLoad(baseUrl: String, secret: String?): WidgetLoadData? {
  val url = "${baseUrl.trimEnd('/')}/api/v1/devicestatus.json?count=12"
  val arr = fetchWidgetJsonArray(url, secret) ?: return null
  return parseWidgetLoad(arr, System.currentTimeMillis())
}

internal fun parseWidgetLoad(arr: JSONArray, nowMs: Long): WidgetLoadData {
  var iob: Pair<Long, Double?>? = null
  var cob: Pair<Long, Double?>? = null
  var forecast: WidgetForecastSeries? = null
  var forecastLoopTimestamp = 0L
  for (index in 0 until arr.length()) {
    val outer = arr.optJSONObject(index) ?: continue
    val row = outer.optJSONObject("forecastStatus") ?: outer
    val loop = row.optJSONObject("loop")
    fun readLoad(kind: String): Pair<Long, Double?>? {
      val clockKey = "${kind}TimestampMs"
      val directPair = outer.has(clockKey)
      val source = if (directPair) outer else row
      val openaps = source.optJSONObject("openaps")
      val payload = if (directPair) null else source.optJSONObject("loop")?.optJSONObject(kind) ?: openaps?.optJSONObject(if (kind == "cob") "meal" else kind)
        ?: (if (kind == "cob") openaps?.optJSONObject("cob") else null)
      val ts = widgetForecastTimestamp(if (payload != null) payload.opt("timestamp") else source.opt(clockKey)) ?: return null
      if (ts <= 0 || ts > nowMs) return null
      val rawValue = if (payload != null) payload.optDouble(kind, Double.NaN)
        else source.optDouble(if (kind == "iob") "iobUnits" else "cobGrams", Double.NaN)
      val valid = rawValue.isFinite() && if (kind == "iob") kotlin.math.abs(rawValue) <= 100 else rawValue in 0.0..1000.0
      // Keep the newest explicit unknown: do not revive an older value.
      return Pair(ts, rawValue.takeIf { valid && widgetTimestampIsFresh(ts, nowMs) })
    }
    readLoad("iob")?.let { if (it.first >= (iob?.first ?: 0L)) iob = it }
    readLoad("cob")?.let { if (it.first >= (cob?.first ?: 0L)) cob = it }
    val loopTs = widgetForecastTimestamp(loop?.opt("timestamp") ?: row.opt("loopTimestampMs")) ?: continue
    val predicted = loop?.optJSONObject("predicted") ?: row.optJSONObject("loopPrediction") ?: continue
    val startMs = widgetForecastTimestamp(predicted.opt("startDate") ?: predicted.opt("startMs")) ?: continue
    val uploadMs = sequenceOf("ts", "created_at", "mills")
      .mapNotNull { widgetForecastTimestamp(row.opt(it)) }
      .firstOrNull()
    val alertSourceMs = uploadMs?.takeIf { it in 1..nowMs && loopTs <= nowMs && startMs <= nowMs }
      ?.let { minOf(it, loopTs, startMs) }
    if (!widgetTimestampIsFresh(loopTs, nowMs) || !widgetTimestampIsFresh(startMs, nowMs)) continue
    val values = predicted.optJSONArray("values") ?: continue
    val rawValues = (0 until minOf(values.length(), 73)).map { values.optDouble(it, Double.NaN) }
    if (rawValues.any { !it.isFinite() || it < -1000 || it > 1000 }) continue
    // A distant, nonphysical Loop tail must not discard useful near-term predictions.
    // Stop before that tail; never bridge an impossible glucose value with interpolation.
    val points = rawValues.takeWhile { it >= MIN_LOOP_FORECAST_GLUCOSE_MG_DL }.mapIndexed { pointIndex, value ->
      WidgetForecastPoint(startMs + pointIndex * WIDGET_FORECAST_STEP_MS, value.roundToInt(), rawSgv = value)
    }
    if (points.size < 2 || points.none { it.ts > nowMs }) continue
    if (loopTs > forecastLoopTimestamp) {
      // Loop uploads mg/dL values; values[0] belongs to startDate (not the next reading).
      val alertClock = alertSourceMs?.takeIf {
        values.length() in 2..289 && (0 until values.length()).all { index ->
          val value = (values.opt(index) as? Number)?.toDouble()
          value != null && value in -1000.0..1000.0
        }
      }
      forecast = WidgetForecastSeries("loop", "Loop", minOf(loopTs, startMs), points, alertSourceTimestampMs = alertClock)
      forecastLoopTimestamp = loopTs
    }
  }
  return WidgetLoadData(iob?.second, cob?.second, iob?.first, cob?.first, forecast)
}

private fun widgetWindowStartMs(entries: List<WidgetEntryPoint>, hours: Int): Long {
  val latestTs = entries.maxOf { it.ts }
  val safeHours = hours.coerceIn(1, 12)
  return latestTs - safeHours.toLong() * 60L * 60L * 1000L
}

private fun widgetDirectionToSymbol(direction: String?): String = when (direction) {
  "DoubleUp" -> "⇈"
  "SingleUp" -> "↑"
  "FortyFiveUp" -> "↗"
  "Flat" -> "→"
  "FortyFiveDown" -> "↘"
  "SingleDown" -> "↓"
  "DoubleDown" -> "⇊"
  else -> "•"
}

private inline fun <T> HttpURLConnection.useConnection(block: (HttpURLConnection) -> T): T {
  try {
    return block(this)
  } finally {
    disconnect()
  }
}
