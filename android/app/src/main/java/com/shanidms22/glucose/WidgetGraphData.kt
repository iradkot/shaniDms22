package com.shanidms22.glucose

internal data class WidgetGraphData(
  val value: Int?,
  val trend: String,
  val timestamp: Long?,
  val iob: String,
  val cob: String,
  val low: Int,
  val high: Int,
  val history: List<WidgetEntryPoint>,
  val forecast: WidgetSummaryForecast?,
  val pointsOnly: Boolean = false,
) {
  /** Anchor offsets to the measured sample. The foreground can publish it before history sync. */
  fun window(hours: Int, now: Long): WidgetGraphWindow? {
    val end = timestamp?.takeIf { it in 1..now } ?: return null
    val latest = value?.takeIf { it > 0 } ?: return null
    val start = end - hours.coerceIn(1, 3) * 3_600_000L
    val observations = history.filter { it.ts in start until end && it.sgv > 0 }
      .distinctBy { it.ts }.sortedBy { it.ts } + WidgetEntryPoint(end, latest, null)
    val fresh = widgetTimestampIsFresh(end, now)
    val loop = forecast?.takeIf { fresh && it.isUpcoming(now) }
    return WidgetGraphWindow(start, observations, loop, fresh)
  }
}

internal data class WidgetGraphWindow(
  val start: Long,
  val observations: List<WidgetEntryPoint>,
  val loop: WidgetSummaryForecast?,
  val fresh: Boolean,
) {
  val current = observations.last()
  val end = loop?.second?.ts ?: current.ts
  fun fraction(ts: Long) = ((ts - start).toDouble() / (end - start)).toFloat()
  fun connects(a: WidgetEntryPoint, b: WidgetEntryPoint) = b.ts - a.ts in 1..600_000L
}
