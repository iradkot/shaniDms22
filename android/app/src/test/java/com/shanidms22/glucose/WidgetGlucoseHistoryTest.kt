package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.net.URLDecoder
import java.util.TimeZone

class WidgetGlucoseHistoryTest {
  private val end = widgetParseTimestamp("2026-09-28T00:30:00Z")!!
  private fun point(min: Int, value: Int = 100) = WidgetEntryPoint(end - min * 60_000L, value, null)
  private val source = WidgetSyncConfiguration.Ready("https://synthetic.invalid", "synthetic-token", true)

  @Test fun shortPollAndForegroundCorrectionPreserveAllThreeOneMinuteWindows() {
    val cached = (0..180).map { point(it) }
    val update = listOf(point(0, 149), point(1, 123), point(1, 109), point(-5), point(181))
    val history = decodeWidgetHistory(encodeWidgetHistory(update + cached, end, WIDGET_GRAPH_HISTORY_MS))
    assertEquals(181, history.size)
    assertEquals(point(1, 123), history[179])
    assertEquals(point(0, 149), history.last())
    val data = WidgetGraphData(149, "→", end, "--", "--", 70, 140, history, null)
    for (hours in 1..3) {
      assertEquals(hours * 60 + 1, data.window(hours, end)!!.observations.size)
      assertNull(missingWidgetHistory(history, end, hours))
    }
  }

  @Test fun earlierMeasurementsCrossMidnightWithoutCountingYesterdayInTodaysRange() {
    var history = emptyList<WidgetEntryPoint>()
    var query = ""
    val result = fetchWidgetDailySummary(source.baseUrl, null, 70, 140, end, TimeZone.getTimeZone("UTC"),
      onReadings = { history = it }, fetch = { url, _ ->
        if (url.contains("entries.json")) {
          query = URLDecoder.decode(url, "UTF-8")
          JSONArray().apply {
            for (min in 0..180 step 5) {
              put(JSONObject().put("date", point(min).ts).put("sgv", if (min > 30) 210 else 100))
            }
          }
        } else null
      })
    val lower = query.substringAfter("find[date][\$gte]=").substringBefore("&").toLong()
    assertTrue(lower <= point(180).ts)
    assertEquals(37, history.size)
    assertEquals(100, result.summary.range!!.inRangePercent)
    assertEquals(30, result.summary.range!!.observedMinutes)
  }

  @Test fun cappedResponsesMoveBackByTimestampAndKeepRealGaps() {
    val cached = (0..100 step 5).map { point(it) }
    assertNull(missingWidgetHistory(cached, end, 1))
    val missing = missingWidgetHistory(cached, end, 2)!!
    assertEquals(point(180).ts until point(100).ts, missing)
    val sourceData = (0..180 step 5).filterNot { it in 120..130 }.map { point(it) }
    var requests = 0
    val older = fetchOlderWidgetHistory(missing, source) { url, _ ->
      requests++
      val upper = URLDecoder.decode(url, "UTF-8").substringAfter("find[date][\$lte]=").substringBefore("&").toLong()
      JSONArray().apply {
        sourceData.filter { it.ts <= upper }.take(4).forEach { put(JSONObject().put("date", it.ts).put("sgv", it.sgv)) }
      }
    }
    assertEquals(4, requests)
    assertEquals(sourceData, decodeWidgetHistory(encodeWidgetHistory(older + cached, end, WIDGET_GRAPH_HISTORY_MS)).reversed())
  }
}
