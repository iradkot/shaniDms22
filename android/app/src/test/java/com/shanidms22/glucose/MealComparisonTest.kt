package com.shanidms22.glucose

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MealComparisonTest {
  private val minute = 60_000L
  private val day = 1440 * minute
  private val selected = MealEntry("selected", day * 10, 10.0, MealKind.JUICE, MealSpeed.FAST)
  private val prior = (1..3).map { selected.copy(id = "previous-$it", timeMs = day * it) }

  private fun readings(meal: MealEntry, change: Int) = (0..60 step 5).map { offset ->
    val base = 100 + (meal.timeMs / day).toInt()
    val delta = when (offset) {
      15 -> change
      30 -> -change
      0, 60 -> 0
      else -> 1
    }
    WidgetEntryPoint(meal.timeMs + offset * minute, base + delta, null)
  }

  private val points = prior.flatMapIndexed { i, meal -> readings(meal, listOf(-5, 12, 70)[i]) }

  private fun compare(
    meals: List<MealEntry> = prior,
    samples: List<WidgetEntryPoint> = points,
    now: Long = selected.timeMs,
  ) = compareMeals(selected, meals, samples, now)

  @Test fun onlyEarlierMatchingReportsCountOnceRegardlessOfOrderingAndUploadState() {
    val fourth = selected.copy(id = "fourth", timeMs = day * 4, state = MealState.SYNCED)
    val later = selected.copy(id = "later", timeMs = day * 11)
    val meals = prior + prior + fourth + selected + later
    val samples = points + points + readings(fourth, 13) + readings(later, 60) + readings(selected, 70)
    assertEquals(MealComparison(4, 12.5, -12.5, 0.0), compare(meals.reversed(), samples.reversed(), day * 12))
    assertEquals(MealComparison(3, 12.0, -12.0, 0.0), compare())
    assertNull(compare(now = selected.timeMs - 1))
  }

  @Test fun distinctExactMatchesAreRequired() {
    val last = prior.last()
    for (different in listOf(
      last.copy(kind = MealKind.CUSTOM),
      last.copy(grams = 10.5),
      last.copy(speed = MealSpeed.MEDIUM),
      prior.first(),
    )) assertNull(compare(prior.take(2) + different))
  }

  @Test fun dropsIncompleteObservationsInsteadOfInferringAFlatResponse() {
    val start = prior.first().timeMs
    for (offset in listOf(0, 15, 30, 60)) {
      val end = start + offset * minute
      assertNull(compare(samples = points.filterNot { it.ts in (end - CGM_SAMPLE_MS)..end }))
    }
    val sparse = points.filterNot { it.ts in (start + 35 * minute)..(start + 50 * minute) }
    assertNull(compare(samples = sparse))
    assertNull(compare(samples = points + WidgetEntryPoint(start, 80, null)))
    assertNull(compare(samples = points.map { if (it.ts == start) it.copy(sgv = 601) else it }))
  }

  @Test fun overlappingReportsExcludeTheCurrentOrEarlierWindow() {
    val other = selected.copy(id = "another", kind = MealKind.LARGE, speed = MealSpeed.SLOW)
    assertNull(compare(prior + other.copy(timeMs = selected.timeMs - 290 * minute)))
    assertNull(compare(prior + other.copy(timeMs = prior.first().timeMs - 290 * minute)))
    assertNull(compare(prior + other.copy(timeMs = prior.first().timeMs + 45 * minute)))
    assertNull(compare(prior + other.copy(timeMs = prior.first().timeMs)))
    val future = other.copy(timeMs = selected.timeMs + minute)
    assertEquals(compare(), compare(prior + future))
    assertNull(compare(prior + future, now = future.timeMs))
  }
}
