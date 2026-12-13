package com.shanidms22.glucose

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetGraphDataTest {
  private val ts = 1_800_000_000_000L
  private fun entry(minutes: Int, glucose: Int = 110) = WidgetEntryPoint(ts + minutes * 60_000L, glucose, null)
  private val pair = WidgetSummaryForecast(WidgetForecastPoint(ts + 300_000L, 150), WidgetForecastPoint(ts + 600_000L, 152))
  private val data = WidgetGraphData(149, "→", ts, "0.8", "0", 70, 140,
    listOf(entry(-180), entry(-120), entry(-60), entry(-15), entry(-5), entry(0, 135), entry(2)), pair)

  @Test fun eachRangePreservesRealTimestampsAndUsesTheCorrectedReading() {
    for (hours in 1..3) {
      val plot = data.window(hours, ts + 79_000L)!!
      assertEquals(entry(-60 * hours), plot.observations.first())
      assertEquals(entry(0, 149), plot.current)
      assertEquals(hours + 3, plot.observations.size)
      assertEquals(pair, plot.loop)
      assertEquals(0f, plot.fraction(plot.start), 0f)
      assertEquals(1f, plot.fraction(pair.second.ts), 0f)
      assertEquals(hours * 60f / (hours * 60 + 10), plot.fraction(ts), .0001f)
      assertEquals((1f + plot.fraction(ts)) / 2f, plot.fraction(pair.first.ts), .0001f)
    }
  }

  @Test fun foregroundReadingAppearsEvenBeforeHistoryIsLoadedAndHolesStayOpen() {
    val plot = data.copy(history = emptyList(), forecast = null).window(2, ts)!!
    assertEquals(listOf(entry(0, 149)), plot.observations)
    assertEquals(1f, plot.fraction(ts), 0f)
    assertTrue(plot.connects(entry(-10), entry(0)))
    assertFalse(plot.connects(entry(-11), entry(0)))
    assertNull(data.copy(value = null).window(1, ts))
    assertNull(data.window(3, ts - 1))
  }

  @Test fun expiredLoopIsRemovedAtTheFirstTargetAndOldCgmIsFlagged() {
    assertNull(data.window(1, pair.first.ts)!!.loop)
    val stale = data.window(1, ts + WIDGET_FORECAST_FRESH_MS)!!
    assertFalse(stale.fresh)
    assertNull(stale.loop)
    val shifted = WidgetSummaryForecast(pair.first.copy(ts = pair.first.ts - 30_000L),
      pair.second.copy(ts = pair.second.ts - 30_000L))
    assertFalse(shifted.alignedWith(ts))
    assertTrue(pair.alignedWith(ts))
    assertEquals(shifted.second.ts, data.copy(forecast = shifted).window(2, ts)!!.end)
  }
}
