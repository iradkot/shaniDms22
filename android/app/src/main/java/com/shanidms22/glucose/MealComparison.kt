package com.shanidms22.glucose

private const val HOUR_MS = 60 * 60_000L
private const val MIN_PRIOR_REPORTS = 3
private const val MIN_OBSERVED_MINUTES = 48 // 80% of the first hour, plus all required endpoints.

/** Median observed CGM changes in mg/dL. These describe prior reports, not the effect of a food. */
internal data class MealComparison(
  val count: Int,
  val delta15: Double,
  val delta30: Double,
  val delta60: Double,
)

internal fun compareMeals(
  selected: MealEntry,
  entries: List<MealEntry>,
  history: List<WidgetEntryPoint>,
  nowMs: Long,
): MealComparison? {
  if (selected.timeMs !in 1..nowMs || !validMealGrams(selected.grams)) return null
  val reports = (listOf(selected) + entries).filter { it.timeMs in 1..nowMs }.distinctBy { it.id }
  fun overlaps(meal: MealEntry) = reports.any {
    it.id != meal.id && it.endMs > meal.timeMs && it.timeMs <= meal.timeMs + HOUR_MS
  }
  if (overlaps(selected)) return null

  val candidates = reports.filter {
    it.kind == selected.kind && it.grams == selected.grams && it.speed == selected.speed &&
      it.timeMs + HOUR_MS < selected.timeMs && !overlaps(it)
  }
  if (candidates.size < MIN_PRIOR_REPORTS) return null
  val byTime = history.filter { it.ts > 0 && it.sgv in 20..600 }.groupBy { it.ts }.toSortedMap()
  val deltas = candidates.mapNotNull { meal ->
    val start = meal.timeMs
    val end = start + HOUR_MS
    val readings = byTime.subMap(start - CGM_SAMPLE_MS, end + 1).values.map { group ->
      val first = group.first()
      if (group.any { it.sgv != first.sgv }) return@mapNotNull null
      first
    }
    // Reuse the daily widget's elapsed-time coverage rules. Range buckets are irrelevant here.
    val observed = calculateWidgetDailyRange(readings, start, end, 20, 600)?.observedMinutes ?: 0
    if (observed < MIN_OBSERVED_MINUTES) return@mapNotNull null
    listOf(15, 30, 60).map { minutes ->
      val (base, after) = measuredMealChange(readings, start, start + minutes * 60_000L)
        ?: return@mapNotNull null
      after.sgv - base.sgv
    }
  }
  if (deltas.size < MIN_PRIOR_REPORTS) return null
  fun median(index: Int): Double {
    val sorted = deltas.map { it[index] }.sorted()
    return (sorted[(sorted.size - 1) / 2] + sorted[sorted.size / 2]) / 2.0
  }
  return MealComparison(deltas.size, median(0), median(1), median(2))
}
