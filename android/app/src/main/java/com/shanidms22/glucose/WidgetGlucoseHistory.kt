package com.shanidms22.glucose

import org.json.JSONArray

internal const val WIDGET_GRAPH_HISTORY_MS = 3 * 3_600_000L
// Both endpoints are visible on an inclusive three-hour axis with one-minute CGM.
internal const val WIDGET_HISTORY_LIMIT = 181

internal fun decodeWidgetHistory(raw: String?): List<WidgetEntryPoint> =
  raw.orEmpty().split(',').mapNotNull { token ->
    val ts = token.substringBefore(':').toLongOrNull() ?: return@mapNotNull null
    val value = token.substringAfter(':', "").toIntOrNull() ?: return@mapNotNull null
    if (ts > 0 && value > 0) WidgetEntryPoint(ts, value, null) else null
  }

/** Earlier items win ties. An incomplete poll must not replace the rest of the measured window. */
internal fun encodeWidgetHistory(points: List<WidgetEntryPoint>, end: Long, duration: Long): String =
  points.asSequence().filter { it.ts in (end - duration)..end && it.sgv > 0 }
    .distinctBy { it.ts }.sortedBy { it.ts }.toList().takeLast(WIDGET_HISTORY_LIMIT)
    .joinToString(",") { "${it.ts}:${it.sgv}" }

/** Only request missing older measurements. Leave real dropouts in the timeline intact. */
internal fun missingWidgetHistory(points: List<WidgetEntryPoint>, end: Long, hours: Int): LongRange? {
  if (end <= 0) return null
  val oldest = points.minOfOrNull { it.ts } ?: end
  if (oldest <= end - hours.coerceIn(1, 3) * 3_600_000L + CGM_SAMPLE_MS) return null
  return (end - WIDGET_GRAPH_HISTORY_MS) until oldest
}

/** Nightscout v1 may cap a response below count. Page backwards by actual date, never by row count. */
internal fun fetchOlderWidgetHistory(
  range: LongRange,
  source: WidgetSyncConfiguration.Ready,
  fetch: (String, String?) -> JSONArray?,
): List<WidgetEntryPoint> {
  val history = mutableListOf<WidgetEntryPoint>()
  var upper = range.last
  repeat(6) {
    val url = widgetRangeQuery(source.baseUrl, "entries.json", "date", range.first.toString(), upper.toString())
    val rows = runCatching { fetch("$url&count=500", source.apiSecretSha1) }.getOrNull() ?: return history
    val page = parseValidWidgetEntries(rows).filter { it.ts in range.first..upper }
    val oldest = page.minOfOrNull { it.ts } ?: return history
    history.addAll(page)
    if (oldest <= range.first) return history
    upper = oldest - 1
  }
  return history
}
