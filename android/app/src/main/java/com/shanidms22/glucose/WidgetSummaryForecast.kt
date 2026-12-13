package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import kotlin.math.abs

internal data class WidgetSummaryForecast(val first: WidgetForecastPoint, val second: WidgetForecastPoint) {
  fun isUpcoming(nowMs: Long) = first.ts > nowMs && second.ts > first.ts
  fun alignedWith(timestamp: Long) = (first.ts - WIDGET_FORECAST_STEP_MS) / 60_000L == timestamp / 60_000L
}

// A credential rotation or change of workspace can keep the same Nightscout URL.
private fun WidgetSyncConfiguration.Ready.summarySourceKey(): String = MessageDigest.getInstance("SHA-256")
  .digest(JSONArray(listOf(baseUrl.trimEnd('/'), ownerUserId, sourceIdentity, apiSecretSha1)).toString().toByteArray())
  .joinToString("") { "%02x".format(it.toInt() and 255) }

/** Persist only the next two published values. The experimental graph cache is never a source. */
internal fun widgetSummaryForecastJson(
  source: WidgetSyncConfiguration.Ready,
  value: Int,
  timestamp: Long,
  loop: WidgetForecastSeries?,
  nowMs: Long,
): String? {
  if (loop?.id != "loop" || loop.points.size < 3) return null
  // parseWidgetLoad verifies the upload, Loop and prediction clocks and takes the oldest.
  val clock = loop.alertSourceTimestampMs ?: return null
  val (start, first, second) = loop.points
  if (!widgetTimestampIsFresh(clock, nowMs) || !widgetTimestampIsFresh(timestamp, nowMs) ||
    !widgetTimestampIsFresh(start.ts, nowMs) || first.ts <= nowMs ||
    abs(start.ts - timestamp) > 60_000L || first.ts != start.ts + WIDGET_FORECAST_STEP_MS ||
    second.ts != first.ts + WIDGET_FORECAST_STEP_MS) return null
  return JSONObject().apply {
    put("source", source.summarySourceKey())
    put("clock", clock)
    put("ts", timestamp)
    put("value", value)
    put("firstTs", first.ts)
    put("first", first.sgv)
    put("second", second.sgv)
  }.toString()
}

internal fun parseWidgetSummaryForecast(
  raw: String,
  source: WidgetSyncConfiguration.Ready,
  value: Int,
  timestamp: Long,
  nowMs: Long,
): WidgetSummaryForecast? = runCatching {
  val data = JSONObject(raw)
  if (value !in 39..400 || !widgetTimestampIsFresh(timestamp, nowMs) ||
    data.getLong("ts") != timestamp || data.getInt("value") != value ||
    !widgetTimestampIsFresh(data.getLong("clock"), nowMs) ||
    data.getString("source") != source.summarySourceKey()) return null
  val firstTs = data.getLong("firstTs")
  val first = data.getInt("first")
  val second = data.getInt("second")
  if (firstTs <= nowMs || abs(firstTs - (timestamp + WIDGET_FORECAST_STEP_MS)) > 60_000L ||
    first !in MIN_LOOP_FORECAST_GLUCOSE_MG_DL..1000 || second !in MIN_LOOP_FORECAST_GLUCOSE_MG_DL..1000) return null
  WidgetSummaryForecast(WidgetForecastPoint(firstTs, first), WidgetForecastPoint(firstTs + WIDGET_FORECAST_STEP_MS, second))
}.getOrNull()
