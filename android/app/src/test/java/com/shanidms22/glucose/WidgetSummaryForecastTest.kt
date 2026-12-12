package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class WidgetSummaryForecastTest {
  private val now = 1_800_000_000_000L
  private val source = WidgetSyncConfiguration.Ready("https://example.invalid", "test-token", true, "owner", "workspace")

  private fun published(
    upload: Long? = now,
    calculation: Long = now,
    start: Long = now,
    values: List<Any> = listOf(107, 111.6, 117, 120),
  ): WidgetForecastSeries? {
    val prediction = JSONObject().put("startDate", start).put("values", JSONArray(values))
    val loop = JSONObject().put("timestamp", calculation).put("predicted", prediction)
    val row = JSONObject().put("created_at", upload).put("loop", loop)
    return parseWidgetLoad(JSONArray().put(row), now).loopForecast
  }

  private fun encode(loop: WidgetForecastSeries?) = widgetSummaryForecastJson(source, 107, now, loop, now)
  private fun read(raw: String, at: Long = now) = parseWidgetSummaryForecast(raw, source, 107, now, at)

  @Test fun `keeps actual Loop times and never uses the start point as a forecast`() {
    val start = now - 20_000L
    val raw = checkNotNull(encode(published(start = start)))
    assertFalse(raw.contains(source.apiSecretSha1))
    val pair = checkNotNull(read(raw))
    assertEquals(WidgetForecastPoint(start + 300_000L, 112), pair.first)
    assertEquals(WidgetForecastPoint(start + 600_000L, 117), pair.second)
    assertNotNull(read(raw, pair.first.ts - 1))
    assertNull(read(raw, pair.first.ts))
  }

  @Test fun `requires a fresh upload, calculation and prediction anchored to this cycle`() {
    val old = now - WIDGET_FORECAST_FRESH_MS
    assertNull(encode(published(upload = null)))
    assertNull(encode(published(upload = old)))
    assertNull(encode(published(upload = now + 1)))
    assertNull(encode(published(calculation = old)))
    assertNull(encode(published(start = now - 300_000L)))
    val raw = checkNotNull(encode(published(upload = old + 1)))
    assertNotNull(read(raw))
    assertNull(read(raw, now + 1))
  }

  @Test fun `never extrapolates or accepts experimental series and malformed points`() {
    assertNull(encode(published(values = listOf(107, 112))))
    assertNull(encode(published(values = listOf(107, -1, 117, 120))))
    assertNull(encode(published(values = listOf(107, "112", 117))))
    assertNull(encode(published()!!.copy(id = "ensemble")))
    assertNull(encode(published()!!.copy(alertSourceTimestampMs = null)))
    assertNull(read("invalid"))
  }

  @Test fun `a changed owner, source, credential or reading cannot reuse a pair`() {
    val raw = checkNotNull(encode(published()))
    for (other in listOf(source.copy(ownerUserId = "other"), source.copy(sourceIdentity = "other"),
      source.copy(apiSecretSha1 = "other"), source.copy(baseUrl = "https://other.invalid"))) {
      assertNull(parseWidgetSummaryForecast(raw, other, 107, now, now))
    }
    assertNull(parseWidgetSummaryForecast(raw, source, 108, now, now))
    assertNull(parseWidgetSummaryForecast(raw, source, 107, now - 1, now))
  }
}
