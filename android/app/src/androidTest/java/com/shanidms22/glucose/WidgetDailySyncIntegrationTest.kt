package com.shanidms22.glucose

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.os.Bundle
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.shanidms22.R
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.util.UUID

/** Exercises the actual background-sync -> preference-store -> launcher path. No real account data. */
@RunWith(AndroidJUnit4::class)
class WidgetDailySyncIntegrationTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()

  @Test fun fullGraphHistorySurvivesDuplicateRowsShortPollAndForegroundUpdate() = withSource { context ->
    val end = System.currentTimeMillis() - 60_000L
    val readings = JSONArray()
    for (index in 0..36) {
      // Two uploads per sample leave just 100 minutes in a fixed-size 42-row poll.
      repeat(2) { readings.put(JSONObject().put("date", end - index * CGM_SAMPLE_MS).put("sgv", 100 + index)) }
    }
    val recent = JSONArray().apply { repeat(42) { put(readings.getJSONObject(it)) } }
    fun sync(full: Boolean) = GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json?count=") -> recent
        url.contains("entries.json") && full -> readings
        else -> null
      }
    }
    assertTrue(sync(true))
    assertEquals(37, GlucoseWidgetUpdater.mealHistory(context).size)
    assertTrue(sync(false))
    assertNull(GlucoseWidgetUpdater.missingHistory(context, 3))
    GlucoseWidgetUpdater.save(context, 141, "→", end + 30_000L, null, null, null, null, null, null, null,
      null, null, null, 70, 200)
    val points = GlucoseWidgetUpdater.mealHistory(context)
    assertEquals(37, points.size)
    assertEquals(end - 35 * CGM_SAMPLE_MS, points.first().ts)
    assertEquals(141, points.last().sgv)
  }

  @Test fun aLateHistoryReplyCannotPopulateAReplacementSource() = withSource { context ->
    val previous = System.currentTimeMillis() - CGM_SAMPLE_MS
    assertTrue(GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json?count=") -> JSONArray().put(JSONObject().put("date", previous).put("sgv", 123))
        url.contains("entries.json") -> {
          context.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE).edit()
            .putString(GlucoseSyncWorker.KEY_BASE_URL, "https://replacement.invalid").commit()
          GlucoseWidgetUpdater.clear(context)
          GlucoseWidgetUpdater.save(context, 156, "→", previous + 60_000L, null, null, null, null, null, null, null,
            null, null, null, 70, 200)
          JSONArray().put(JSONObject().put("date", previous).put("sgv", 123))
        }
        else -> null
      }
    })
    assertEquals(listOf(156), GlucoseWidgetUpdater.mealHistory(context).map { it.sgv })
  }

  @Test fun changingRangesImmediatelyInvalidatesAndRefreshesDailyTir() = withSource { context ->
    val now = System.currentTimeMillis()
    val source = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as WidgetSyncConfiguration.Ready
    val range = calculateWidgetDailyRange(parseValidWidgetEntries(readings(now)), widgetStartOfDayMs(now), now, 70, 200)
    WidgetDailySummaryStore.save(context, source, WidgetDailySyncResult(
      WidgetDailySummary(widgetStartOfDayMs(now), now, 70, 200, range, null), null, null))
    assertEquals(100, WidgetDailySummaryStore.read(context)?.range?.inRangePercent)
    var refreshes = 0
    val refresh: (Context) -> Unit = { current ->
      GlucoseWidgetSync.refreshDailyIfNeeded(current) { refreshes++ }
    }
    GlucoseWidgetUpdater.setThresholds(context, 110, 180, refresh)
    assertNull(WidgetDailySummaryStore.read(context))
    assertEquals(1, refreshes)
    GlucoseWidgetUpdater.setThresholds(context, 110, 180, refresh)
    assertEquals(1, refreshes)
  }

  @Test fun emptyFreshSummaryStillRequestsForegroundRecovery() = withSource { context ->
    val now = System.currentTimeMillis()
    val source = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as WidgetSyncConfiguration.Ready
    WidgetDailySummaryStore.save(context, source, WidgetDailySyncResult(
      WidgetDailySummary(widgetStartOfDayMs(now), now, 70, 200, null, null), null, null))
    var refreshes = 0
    GlucoseWidgetSync.refreshDailyIfNeeded(context) { refreshes++ }
    assertEquals("A completed but empty fetch must not suppress recovery for five minutes", 1, refreshes)
    GlucoseWidgetSync.refreshDailyIfNeeded(context) { refreshes++ }
    assertEquals("Repeated renders must respect the one-minute retry throttle", 1, refreshes)
  }

  @Test fun publishedLoopPairBelongsToTheSyncedReadingAndSource() = withSource { context ->
    val now = System.currentTimeMillis()
    val reading = now - 30_000L
    val entries = JSONArray().put(JSONObject().put("date", reading).put("sgv", 107))
    val prediction = JSONObject().put("startDate", widgetIsoUtc(reading))
      .put("values", JSONArray(listOf(107, 112, 117, 119)))
    val status = JSONObject().put("created_at", widgetIsoUtc(now)).put("loop",
      JSONObject().put("timestamp", widgetIsoUtc(now)).put("predicted", prediction))
    assertTrue(GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json") -> entries
        url.contains("devicestatus") -> JSONArray().put(status)
        else -> JSONArray()
      }
    })

    val pair = checkNotNull(GlucoseWidgetUpdater.readSummaryForecast(context, 107, reading))
    assertEquals(112, pair.first.sgv)
    assertEquals(reading + 5 * 60_000L, pair.first.ts)
    assertEquals(117, pair.second.sgv)
    assertEquals(reading + 10 * 60_000L, pair.second.ts)
    assertNull("A corrected reading invalidates the pair", GlucoseWidgetUpdater.readSummaryForecast(context, 108, reading))
    assertNull("A different CGM cycle cannot reuse the pair", GlucoseWidgetUpdater.readSummaryForecast(context, 107, reading - 5 * 60_000L))

    // Simulate a source change before the old preferences have been cleared.
    context.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE).edit()
      .putString(GlucoseSyncWorker.KEY_BASE_URL, "https://replacement.invalid").commit()
    assertNull(GlucoseWidgetUpdater.readSummaryForecast(context, 107, reading))
  }

  @Test fun dailyRangeReachesLauncherBeforeOptionalInsulinRequests() = withSource { context ->
    val now = System.currentTimeMillis()
    val entries = readings(now)
    var checkedEarlyRange = false
    var earlyRangeWasReady = true
    assertTrue(GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json") -> entries
        url.contains("devicestatus") -> JSONArray()
        else -> {
          checkedEarlyRange = true
          val early = WidgetDailySummaryStore.read(context)
          earlyRangeWasReady = earlyRangeWasReady && early?.range?.inRangePercent == 100
          throw IOException("Simulated optional endpoint outage")
        }
      }
    })
    assertTrue(checkedEarlyRange)
    assertTrue("Today's CGM must be stored before requesting optional insulin history", earlyRangeWasReady)
    val summary = WidgetDailySummaryStore.read(context)
    assertEquals(100, summary?.range?.inRangePercent)
    assertNull(summary?.insulin?.today)
    instrumentation.runOnMainSync {
      val views = GlucoseSummaryWidgetRenderer.build(context, 90328001, Bundle(), summary, 100, "→", now)
      val root = views.apply(context, FrameLayout(context)) as ViewGroup
      assertEquals("100%", root.findViewById<TextView>(R.id.summary_tir).text.toString().replace(Regex("\\p{Cf}"), ""))
      assertFalse(root.findViewById<TextView>(R.id.summary_coverage).text.toString().contains("No readings"))
    }
  }

  @Test fun optionalHistoryFailureKeepsTodayInsulinAndRange() = withSource { context ->
    val now = System.currentTimeMillis()
    val start = widgetStartOfDayMs(now)
    var treatmentRequest = 0
    assertTrue(GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json") -> readings(now)
        url.contains("devicestatus") -> JSONArray()
        url.contains("treatments") -> {
          treatmentRequest++
          if (treatmentRequest > 1) throw IOException("Simulated historical outage")
          JSONArray().put(JSONObject().put("eventType", "Temp Basal").put("enteredBy", "loop://qa")
            .put("created_at", widgetIsoUtc(start)).put("duration", (now - start) / 60_000.0)
            .put("amount", 2.0))
        }
        else -> error("Unexpected endpoint")
      }
    })
    val summary = WidgetDailySummaryStore.read(context)!!
    assertEquals(100, summary.range!!.inRangePercent)
    assertNotNull(summary.insulin?.today)
    assertEquals(2.0, summary.insulin!!.today!!.totalBasal!!, 0.000001)
    assertFalse(summary.insulin!!.today!!.basalEstimated)
    assertNull(summary.insulin!!.weekAverage)
  }

  @Test fun programmedRateCannotBecomeRecordedBasalAfterSyncAndStore() = withSource { context ->
    val now = System.currentTimeMillis()
    val start = widgetStartOfDayMs(now)
    assertTrue(GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json") -> readings(now)
        url.contains("devicestatus") -> JSONArray()
        url.contains("treatments") -> JSONArray().put(JSONObject()
          .put("eventType", "Temp Basal").put("enteredBy", "loop://qa")
          .put("created_at", widgetIsoUtc(start)).put("duration", (now - start) / 60_000.0)
          .put("absolute", 1.0).put("rate", 1.0))
        else -> error("Unexpected endpoint")
      }
    })
    val today = WidgetDailySummaryStore.read(context)!!.insulin!!.today!!
    assertNull("Elapsed programmed duration does not prove delivered basal", today.totalBasal)
    assertNull(today.totalInsulin)
    assertEquals(0.0, today.basalCoveragePercent, 0.0)
    assertEquals(0.0, today.totalBolus!!, 0.0)
  }

  @Test fun accountReplacementWhileHistoryLoadsCannotRepublishPreviousSummary() = withSource { context ->
    val now = System.currentTimeMillis()
    var switched = false
    GlucoseWidgetSync.syncOnce(context) { url, _ ->
      when {
        url.contains("entries.json") -> readings(now)
        url.contains("devicestatus") -> JSONArray()
        else -> {
          if (!switched) {
            switched = true
            context.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE).edit()
              .putString(GlucoseSyncWorker.KEY_BASE_URL, "https://replacement.invalid").commit()
            GlucoseWidgetUpdater.clear(context)
          }
          JSONArray()
        }
      }
    }
    assertTrue(switched)
    assertNull(WidgetDailySummaryStore.read(context))
  }

  private fun readings(now: Long): JSONArray {
    val result = JSONArray()
    var ts = widgetStartOfDayMs(now) - 5 * 60_000L
    while (ts <= now) {
      result.put(JSONObject().put("_id", ts.toString()).put("date", ts).put("sgv", 100).put("direction", "Flat"))
      ts += 5 * 60_000L
    }
    return result
  }

  private fun withSource(block: (Context) -> Unit) {
    val context = IsolatedContext(instrumentation.targetContext)
    try {
      check(GlucoseWidgetCredentialStore.writeSyncConfiguration(
        context, "https://widget-test.invalid", "synthetic-read-token", true,
        "daily-widget-test-owner", "d".repeat(40),
      ).effectiveEnabled)
      GlucoseWidgetUpdater.setThresholds(context, 70, 200) { }
      block(context)
    } finally { context.cleanUp() }
  }

  private class IsolatedContext(base: Context) : ContextWrapper(base) {
    private val prefix = "daily_sync_test_${UUID.randomUUID()}_"
    private val files = mutableSetOf<String>()
    override fun getApplicationContext(): Context = this
    override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
      val isolated = prefix + name
      files.add(isolated)
      return baseContext.getSharedPreferences(isolated, mode)
    }
    fun cleanUp() = files.forEach {
      baseContext.getSharedPreferences(it, Context.MODE_PRIVATE).edit().clear().commit()
      baseContext.deleteSharedPreferences(it)
    }
  }
}
