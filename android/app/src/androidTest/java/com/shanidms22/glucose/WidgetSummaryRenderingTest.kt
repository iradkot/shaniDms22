package com.shanidms22.glucose

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.RemoteViews
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.shanidms22.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Locale
import java.util.UUID
import kotlin.math.roundToInt

/** Applies the real launcher RemoteViews on Android and exports reviewable native screenshots. */
@RunWith(AndroidJUnit4::class)
class WidgetSummaryRenderingTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val widgetId = 90327001

  private data class Size(val widthDp: Int, val heightDp: Int)

  @Test fun fullWidgetShowsRangeAndInsulinVisually() = render("full-en", Size(340, 300),
    build = { context, options -> views(context, options, fixture()) },
    verify = { root ->
      assertReadable(root, "82", "Basal", "Bolus")
      val bar = root.findViewById<ImageView>(R.id.summary_range_ring)
      assertTrue("Range distribution should span the widget", bar.drawable != null && bar.width > root.width * 0.8)
      assertTrue(root.findViewById<TextView>(R.id.summary_basal_status).text.contains("26.0"))
      assertTrue(root.findViewById<TextView>(R.id.summary_bolus_baseline).text.contains("7.0"))
    })

  @Test fun overviewSeparatesPublishedLoopPointsAndPartialBasal() {
    for (language in listOf("en", "he")) for (size in listOf(Size(230, 200), Size(340, 260))) {
      render("overview-$language-${size.widthDp}", size, language = language,
        build = { context, options ->
          val now = System.currentTimeMillis()
          val partial = WidgetInsulinComparison(
            widgetInsulinStats(0.1, 16.6, 3.0, 60_000, "partial"),
            widgetInsulinStats(0.2, 19.2, 5.0, 90_000, "partial"), null, 0)
          val data = fixture().copy(high = 140, range = WidgetDailyRange(7, 67, 26, 99, 700), insulin = partial)
          GlucoseSummaryWidgetRenderer.build(context, widgetId, options, data, 107, "↗", now, pair(now))
        }, verify = { root ->
          assertReadable(root, "107", "112", "117", "67%", "7%", "26%", "16.6", "19.2", "0.1", "3%")
          val measured = root.findViewById<TextView>(R.id.summary_glucose)
          assertEquals("107", plainText(measured))
          assertTrue(measured.textSize > root.findViewById<TextView>(R.id.summary_forecast_first).textSize * 2)
          assertTrue(plainText(root.findViewById(R.id.summary_forecast_title)).contains("Loop"))
          assertTrue(plainText(root.findViewById(R.id.summary_first_time)).contains("+5"))
          assertTrue(plainText(root.findViewById(R.id.summary_second_time)).contains("+10"))
          for (id in listOf(R.id.summary_first_time, R.id.summary_second_time)) {
            assertTrue("Show the forecast clock even between refreshes", plainText(root.findViewById(id)).contains(":"))
          }
          assertTrue(plainText(root.findViewById(R.id.summary_in_range)).contains("70–140"))
          assertFalse("Partial coverage must not become an insulin split", images(root).any { it.id == R.id.summary_insulin_split })
          textViews(root).filter { it.id != View.NO_ID && it.text.isNotBlank() }.forEach {
            assertTextFullyVisible(root, it, "Overview metric")
          }
        })
    }
  }

  @Test fun expiredOrMissingForecastCannotMasqueradeAsLive() {
    for (minutes in listOf(0, 6, 21)) render("fallback-$minutes", Size(300, 250),
      build = { context, options ->
        val ts = System.currentTimeMillis() - minutes * 60_000L
        GlucoseSummaryWidgetRenderer.build(context, widgetId, options, fixture(), 107, "↗", ts,
          if (minutes == 0) null else pair(ts))
      },
      verify = { root ->
        assertReadable(root, "107", if (minutes > 15) "Old CGM" else "No Loop forecast")
        assertEquals(View.GONE, root.findViewById<View>(R.id.summary_forecast_pair).visibility)
        assertTrue(root.findViewById<TextView>(R.id.summary_forecast_first).text.isEmpty())
        assertFalse(textViews(root).any { it.text.contains("↗") })
      })
  }

  @Test fun detailPagesSeparateMeasurementsFromPredictions() {
    for (page in listOf(SummaryPage.GLUCOSE, SummaryPage.RANGE)) render("detail-$page", Size(250, 250),
      page = page, build = { context, options ->
        val now = System.currentTimeMillis()
        GlucoseSummaryWidgetRenderer.build(context, widgetId, options, fixture(), 107, "↗", now, pair(now))
      }, verify = { root ->
        if (page == SummaryPage.GLUCOSE) {
          assertReadable(root, "107", "112", "117", "Loop", "↗", "+5", "+10")
          assertEquals(View.GONE, root.findViewById<View>(R.id.summary_detail_bar).visibility)
        } else {
          assertEquals(View.VISIBLE, root.findViewById<View>(R.id.summary_detail_bar).visibility)
          assertEquals("82%", plainText(root.findViewById(R.id.summary_value_1)))
          assertReadable(root, "4%", "82%", "14%", "96%")
          assertFalse(textViews(root).any { it.text.contains("Loop") })
        }
        assertTrue(root.findViewById<View>(R.id.summary_close).hasOnClickListeners())
      })
  }

  @Test fun reusingGlucoseDetailsClearsTheOldTrendAndForecast() {
    for (language in listOf("en", "he")) render("stale-detail-$language", Size(230, 200), language = language,
      page = SummaryPage.GLUCOSE, fontScale = 1.3f,
      build = { context, options ->
        val now = System.currentTimeMillis()
        GlucoseSummaryWidgetRenderer.build(context, widgetId, options, fixture(), 107, "↗", now, pair(now))
      }, refresh = { context, options ->
        val stale = System.currentTimeMillis() - 21 * 60_000L
        GlucoseSummaryWidgetRenderer.build(context, widgetId, options, fixture(), 100, "↗", stale, pair(stale))
      }, verify = { root ->
        assertEquals(View.GONE, root.findViewById<View>(R.id.summary_detail_pair).visibility)
        assertTrue(root.findViewById<TextView>(R.id.summary_value_2).text.isEmpty())
        assertTrue(root.findViewById<TextView>(R.id.summary_value_3).text.isEmpty())
        assertFalse(textViews(root).any { it.text.contains("↗") })
        assertEquals("100", plainText(root.findViewById(R.id.summary_value_1)))
      })
  }

  private fun pair(ts: Long) = WidgetSummaryForecast(
    WidgetForecastPoint(ts + WIDGET_FORECAST_STEP_MS, 112),
    WidgetForecastPoint(ts + 2 * WIDGET_FORECAST_STEP_MS, 117))

  @Test fun compactWidgetKeepsRangeAndInsulinVisible() = render("compact-en", Size(240, 180),
    build = { context, options -> views(context, options, fixture()) },
    verify = { root -> assertReadable(root, "82", "26") })

  @Test fun minimumWidgetSizeKeepsRangeAndInsulinVisible() = render("minimum-en", Size(180, 110),
    build = { context, options -> views(context, options, fixture()) },
    verify = { root -> assertReadable(root, "82", "26") })

  @Test fun minimumHebrewWidgetKeepsRangeAndInsulinVisible() = render("minimum-he", Size(180, 110), language = "he",
    build = { context, options -> views(context, options, fixture()) },
    verify = { root ->
      assertReadable(root, "82", "26")
      assertEquals(View.LAYOUT_DIRECTION_RTL, root.layoutDirection)
      assertTrue("Hebrew labels must be visible at minimum size", textViews(root).any {
        it.text.any { letter -> letter in '\u0590'..'\u05FF' }
      })
    })

  @Test fun minimumWidgetAtLargerFontKeepsPrimaryMetricsVisible() = render("minimum-large-font-en", Size(180, 110), fontScale = 1.3f,
    build = { context, options -> views(context, options, fixture()) },
    verify = { root -> assertReadable(root, "82", "26") })

  @Test fun defaultWidgetSizeKeepsRangeAndInsulinVisible() = render("default-en", Size(250, 250),
    build = { context, options -> views(context, options, fixture()) },
    verify = { root -> assertReadable(root, "82", "26") })

  @Test fun mediumHeightKeepsRangeAndInsulinVisible() = render("medium-en", Size(250, 220),
    build = { context, options -> views(context, options, fixture()) },
    verify = { root -> assertReadable(root, "82", "26") })

  @Test fun hebrewWidgetRendersRightToLeft() = render("full-he", Size(340, 300), language = "he",
    build = { context, options -> views(context, options, fixture()) },
    verify = { root ->
      assertReadable(root, "82", "26")
      assertEquals(View.LAYOUT_DIRECTION_RTL, root.layoutDirection)
      assertTrue("Hebrew labels must be visible", textViews(root).any { it.text.any { letter -> letter in '\u0590'..'\u05FF' } })
    })

  @Test fun missingDataDoesNotBecomeZeroPercentOrZeroInsulin() = render("missing-en", Size(340, 300),
    build = { context, options -> views(context, options, null) },
    verify = { root ->
      assertReadable(root)
      val visibleText = textViews(root).joinToString("\n") { it.text.toString() }
      assertFalse("Missing range is not 0%", Regex("(?<![0-9])0%").containsMatchIn(visibleText))
      assertFalse("Missing insulin is not zero", Regex("(?<![0-9])0(?:\\.0)?\\s*U").containsMatchIn(visibleText))
    })

  @Test fun estimatedTotalsPreserveRecordedEvidenceInEnglishAndHebrew() {
    for (language in listOf("en", "he")) render("default-estimated-$language", Size(250, 250), page = SummaryPage.INSULIN, language = language,
      build = { context, options ->
        val stats = widgetInsulinStats(1.0, 2.0, 30.0, 60_000, "partial")
          .copy(estimatedBasalUnits = 4.0, estimatedTotalUnits = 6.0)
        views(context, options, fixture().copy(insulin = WidgetInsulinComparison(stats, null, null, 0)))
      },
      verify = { root ->
        val headline = root.findViewById<TextView>(R.id.summary_insulin_total)
        assertTrue("Estimated total must visibly carry its approximation sign", plainText(headline).contains("≈"))
        assertTrue("Estimated total retains its amount", unitsPattern(6).containsMatchIn(plainText(headline)))
        val basal = root.findViewById<TextView>(R.id.summary_basal)
        assertTrue("Basal uses the estimate basis", plainText(basal).contains("≈") && unitsPattern(4).containsMatchIn(plainText(basal)))
        val coverage = root.findViewById<TextView>(R.id.summary_insulin_coverage)
        assertTrue("Recorded basal remains visible separately", unitsPattern(1).containsMatchIn(plainText(coverage)))
        assertTrue("Recorded time coverage remains 30%", plainText(coverage).contains("30%"))
        listOf(headline, basal, coverage).forEach { assertTextFullyVisible(root, it, "Insulin evidence") }
      })
  }

  @Test fun insulinDetailsShowTheEstimateAndPartialEvidenceTogether() {
    for (language in listOf("en", "he")) for (size in listOf(Size(230, 200), Size(360, 274))) {
      render("insulin-estimate-$language-${size.widthDp}", size, page = SummaryPage.INSULIN, language = language,
        fontScale = if (size.widthDp == 230) 1.3f else 1f,
        build = { context, options ->
          val today = widgetInsulinStats(0.1, 20.2, 3.0, 2_400_000, "partial")
            .copy(estimatedBasalUnits = 12.3, estimatedTotalUnits = 32.5)
          val baseline = widgetInsulinStats(13.2, 19.2)
          views(context, options, fixture().copy(insulin = WidgetInsulinComparison(today, baseline, null, 0)))
        }, verify = { root ->
          assertReadable(root, "≈32.5", "≈12.3", "20.2", "0.1", "3%", "38%", "62%", "32.4")
          assertEquals(View.VISIBLE, root.findViewById<View>(R.id.summary_insulin_split).visibility)
          textViews(root).filter { it.text.isNotBlank() }.forEach { assertTextFullyVisible(root, it, "Insulin detail") }
        })
    }
  }

  @Test fun missingBolusDoesNotHideReconstructedBasalOrInventATotal() =
    render("basal-only", Size(340, 260), page = SummaryPage.INSULIN,
      build = { context, options ->
        val stats = widgetInsulinStats(0.1, null, 3.0, 60_000, "partial").copy(estimatedBasalUnits = 12.3)
        views(context, options, fixture().copy(insulin = WidgetInsulinComparison(stats, null, null, 0)))
      }, verify = { root ->
        assertReadable(root, "≈12.3", "0.1", "3%", "Total unavailable")
        assertTrue(plainText(root.findViewById(R.id.summary_insulin_total)).contains("—"))
        assertTrue(plainText(root.findViewById(R.id.summary_bolus)).contains("—"))
        assertEquals(View.GONE, root.findViewById<View>(R.id.summary_insulin_split).visibility)
      })

  @Test fun enlargedFontKeepsPrimaryMetricsVisible() = render("large-font-en", Size(340, 360), fontScale = 1.3f,
    build = { context, options -> views(context, options, fixture()) },
    verify = { root -> assertReadable(root, "82", "26") })

  @Test fun defaultWidgetPreservesPartialBasalAndComparisonAmounts() = render("default-partial-recorded-en", Size(250, 250), page = SummaryPage.INSULIN,
    build = { context, options ->
      val partial = WidgetInsulinComparison(
        widgetInsulinStats(2.0, 8.0, 20.0, 60_000, "partial"),
        widgetInsulinStats(3.0, 6.0, 30.0, 90_000, "partial"), null, 0)
      views(context, options, fixture().copy(insulin = partial))
    },
    verify = { root ->
      assertReadable(root, "8.0", "6.0")
      val basal = root.findViewById<TextView>(R.id.summary_basal)
      val basalText = plainText(basal)
      assertTrue("Recorded basal subtotal must not disappear: $basalText", unitsPattern(2).containsMatchIn(basalText))
      assertTrue("Recorded basal must be explicitly partial, never a complete dose: $basalText",
        Regex("partial|subtotal|incomplete", RegexOption.IGNORE_CASE).containsMatchIn(basalText))
      assertTextFullyVisible(root, basal, "Recorded basal subtotal")
      val insulinPanel = root.findViewById<View>(R.id.summary_insulin_panel)
      val coverage = textViews(insulinPanel).firstOrNull { text ->
        val value = plainText(text)
        Regex("(?<![0-9])20(?:\\.0)?%").containsMatchIn(value) &&
          Regex("cover|record", RegexOption.IGNORE_CASE).containsMatchIn(value)
      }
      assertTrue("Basal coverage must visibly say 20%, independently of glucose coverage", coverage != null)
      assertTextFullyVisible(root, coverage!!, "Basal coverage")

      val title = root.findViewById<TextView>(R.id.summary_insulin_title)
      assertTrue("Missing total must be explicit", plainText(title).contains("Total unavailable"))
      assertTextFullyVisible(root, title, "Missing insulin total label")
      val today = root.findViewById<TextView>(R.id.summary_insulin_total)
      assertTrue("A recorded subtotal is not a complete insulin total", plainText(today).contains("—"))
      assertTextFullyVisible(root, today, "Missing total amount")
      assertTrue("Recorded subtotal must remain separately visible", plainText(coverage).contains("Recorded") &&
        unitsPattern(10).containsMatchIn(plainText(coverage)))

      val comparisonPanel = root.findViewById<View>(R.id.summary_comparison_button)
      val baseline = textViews(comparisonPanel).firstOrNull { unitsPattern(6).containsMatchIn(plainText(it)) }
      assertTrue("Yesterday's 6 U baseline must remain visible at the default height; a delta alone is insufficient", baseline != null)
      assertTextFullyVisible(root, baseline!!, "Yesterday's bolus amount")
      assertTrue("Same clock cutoff must remain visible alongside the amounts", plainText(baseline).contains("same time"))
      assertTrue("The baseline must identify yesterday's bolus", textViews(comparisonPanel).any {
        val value = plainText(it)
        value.contains("Bolus", ignoreCase = true) && value.contains("yesterday", ignoreCase = true)
      })
      assertFalse("Partial basal and bolus must not be presented as a complete 10 U headline",
        unitsPattern(10).containsMatchIn(plainText(today)))
    })

  @Test fun changeMatchesTheDisplayedBolusAmounts() = render("rounded-bolus-en", Size(340, 300), page = SummaryPage.INSULIN,
    build = { context, options ->
      val partial = WidgetInsulinComparison(
        widgetInsulinStats(0.1, 16.64, 3.0, 60_000, "partial"),
        widgetInsulinStats(0.2, 19.16, 5.0, 90_000, "partial"), null, 0)
      views(context, options, fixture().copy(insulin = partial))
    },
    verify = { root ->
      assertReadable(root, "16.6", "19.2", "−2.6")
    })

  @Test fun partialBasalShowsRecordedBolusAndComparesBolusOnly() = render("partial-recorded-en", Size(340, 300), page = SummaryPage.INSULIN,
    build = { context, options ->
      val partial = WidgetInsulinComparison(
        widgetInsulinStats(2.0, 8.0, 20.0, 60_000, "partial"),
        widgetInsulinStats(3.0, 6.0, 30.0, 90_000, "partial"), null, 0)
      views(context, options, fixture().copy(insulin = partial))
    },
    verify = { root ->
      assertReadable(root, "8.0")
      assertTrue("Two comparison bars expected", images(root).count { it.drawable != null } == 2)
      assertTrue(root.findViewById<TextView>(R.id.summary_insulin_title).text.contains("Total unavailable"))
      assertTrue(root.findViewById<TextView>(R.id.summary_insulin_total).text.contains("—"))
      assertTrue(Regex("partial|subtotal|incomplete", RegexOption.IGNORE_CASE)
        .containsMatchIn(plainText(root.findViewById(R.id.summary_basal))))
      assertTrue(root.findViewById<TextView>(R.id.summary_comparison_title).text.contains("Bolus"))
      assertTrue(root.findViewById<TextView>(R.id.summary_comparison_delta).text.contains("+2.0"))
      assertFalse(textViews(root).any { it.text.contains("estimated") || it.text.contains("≈") })
    })

  @Test fun defaultHebrewPartialWidgetKeepsWeeklyValuesReadable() = render("default-partial-week-he", Size(250, 250), page = SummaryPage.INSULIN, language = "he",
    build = { context, options ->
      GlucoseSummaryWidgetPreferences.toggle(context, widgetId)
      views(context, options, fixture().copy(insulin = WidgetInsulinComparison(
        widgetInsulinStats(2.0, 8.0, 20.0, 60_000, "partial"), null,
        widgetInsulinStats(null, 6.0, 0.0, 0, "partial"), 7)))
    },
    verify = { root ->
      listOf(R.id.summary_basal,
        R.id.summary_bolus, R.id.summary_insulin_coverage, R.id.summary_comparison_hint).forEach {
        assertTextFullyVisible(root, root.findViewById(it), "Hebrew data label")
      }
      assertTrue(plainText(root.findViewById(R.id.summary_basal)).contains("חלקי"))
      assertTrue(unitsPattern(6).containsMatchIn(plainText(root.findViewById(R.id.summary_comparison_hint))))
      assertTrue(plainText(root.findViewById(R.id.summary_comparison_hint)).contains("אותה שעה"))
    })

  @Test fun nearlyCompleteBasalDoesNotRoundIntoCompleteCoverage() = render("default-nearly-complete-basal-en", Size(250, 250), page = SummaryPage.INSULIN,
    build = { context, options ->
      val partial = WidgetInsulinComparison(widgetInsulinStats(0.2, 8.0, 99.95, 59_970, "partial"), null, null, 0)
      views(context, options, fixture().copy(insulin = partial))
    },
    verify = { root ->
      val basal = root.findViewById<TextView>(R.id.summary_basal)
      assertTrue("Known fractional basal must remain visible", Regex("(?<![0-9.])0\\.2\\s*U").containsMatchIn(plainText(basal)))
      assertTrue("Near-complete basal is still partial", plainText(basal).contains("partial", ignoreCase = true))
      assertTextFullyVisible(root, basal, "Nearly complete basal subtotal")
      val coverage = textViews(root).firstOrNull { plainText(it).contains("<100%") }
      assertTrue("99.95% coverage must display <100%, not a false complete 100%", coverage != null)
      assertTextFullyVisible(root, coverage!!, "Nearly complete basal coverage")
      assertFalse("Coverage must not claim exactly 100%", textViews(root).any {
        Regex("(?<![0-9<])100%").containsMatchIn(plainText(it))
      })
      assertTrue("Total remains unavailable instead of a partial 8.2 U total", plainText(root.findViewById(R.id.summary_insulin_total)).contains("—"))
      assertTrue("Known bolus remains separately visible", unitsPattern(8)
        .containsMatchIn(plainText(root.findViewById(R.id.summary_bolus))))
    })

  @Test fun absentBasalEvidenceStaysUnknownWhileRecordedZeroRemainsZero() {
    render("default-no-basal-evidence-en", Size(250, 250), page = SummaryPage.INSULIN,
      build = { context, options ->
        val partial = WidgetInsulinComparison(widgetInsulinStats(null, 8.0, 0.0, 0, "partial"), null, null, 0)
        views(context, options, fixture().copy(insulin = partial))
      },
      verify = { root ->
        val basal = root.findViewById<TextView>(R.id.summary_basal)
        assertTrue("Absent basal evidence must show an unknown amount", plainText(basal).contains("—"))
        assertFalse("No basal evidence is not a known zero dose", unitsPattern(0).containsMatchIn(plainText(basal)))
        assertTextFullyVisible(root, basal, "Unknown basal")
        assertTrue("Total stays unknown without basal", plainText(root.findViewById(R.id.summary_insulin_total)).contains("—"))
        assertTrue("Known bolus survives absent basal evidence", unitsPattern(8)
          .containsMatchIn(plainText(root.findViewById(R.id.summary_bolus))))
      })
    render("default-recorded-zero-basal-en", Size(250, 250), page = SummaryPage.INSULIN,
      build = { context, options ->
        val recorded = WidgetInsulinComparison(widgetInsulinStats(0.0, 8.0, 100.0, 60_000), null, null, 0)
        views(context, options, fixture().copy(insulin = recorded))
      },
      verify = { root ->
        val basal = root.findViewById<TextView>(R.id.summary_basal)
        assertTrue("Recorded zero basal must display 0 U", unitsPattern(0).containsMatchIn(plainText(basal)))
        assertFalse("Recorded zero is not unknown", plainText(basal).contains("—"))
        assertTextFullyVisible(root, basal, "Recorded zero basal")
      })
  }

  @Test fun minimumWidgetPreservesKnownPartialBasalWithoutAnUnlabeledRatio() = render("minimum-partial-recorded-en", Size(180, 110),
    build = { context, options ->
      val partial = WidgetInsulinComparison(widgetInsulinStats(2.0, 8.0, 20.0, 60_000, "partial"), null, null, 0)
      views(context, options, fixture().copy(insulin = partial))
    },
    verify = { root ->
      assertReadable(root, "82")
      val basal = root.findViewById<TextView>(R.id.summary_compact_split_legend)
      assertTrue("Minimum widget must preserve the recorded subtotal", unitsPattern(10).containsMatchIn(plainText(basal)))
      assertTrue("Minimum widget must identify the recorded basis", plainText(basal).contains("Recorded", ignoreCase = true))
      assertTextFullyVisible(root, basal, "Compact recorded subtotal")
      val bolus = root.findViewById<TextView>(R.id.summary_insulin_total)
      assertTrue("Compact headline must show the total is unavailable", plainText(bolus).contains("Total") && plainText(bolus).contains("—"))
      assertTextFullyVisible(root, bolus, "Compact missing total")
      assertFalse("A partial compact widget cannot show an unlabeled complete insulin ratio",
        images(root).any { it.id == R.id.summary_insulin_split })
    })

  @Test fun weeklyComparisonSelectionRendersDistinctPeriod() = render("week-en", Size(340, 300),
    build = { context, options ->
      assertFalse(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId))
      GlucoseSummaryWidgetPreferences.toggle(context, widgetId)
      assertTrue(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId))
      views(context, options, fixture())
    },
    verify = { root ->
      assertReadable(root, "82")
      val baseline = plainText(root.findViewById(R.id.summary_bolus_baseline))
      assertTrue("Weekly comparison label must be explicit", baseline.contains("avg") && baseline.contains("9.0"))
    })

  @Test fun comparisonPreferenceBelongsToEachWidget() {
    val context = RenderingContext(instrumentation.targetContext, "preferences")
    try {
      assertFalse(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId))
      GlucoseSummaryWidgetPreferences.toggle(context, widgetId)
      assertTrue(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId))
      assertFalse(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId + 1))
      GlucoseSummaryWidgetPreferences.toggle(context, widgetId)
      assertFalse(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId))
      GlucoseSummaryWidgetPreferences.toggle(context, widgetId)
      GlucoseSummaryWidgetPreferences.toggle(context, widgetId + 1)
      GlucoseSummaryWidgetPreferences.remove(context, intArrayOf(widgetId))
      assertFalse(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId))
      assertTrue(GlucoseSummaryWidgetPreferences.isWeek(context, widgetId + 1))
    } finally { context.cleanUp() }
  }

  private fun fixture(): WidgetDailySummary {
    val now = System.currentTimeMillis()
    return WidgetDailySummary(widgetStartOfDayMs(now), now, 70, 180,
      WidgetDailyRange(4, 82, 14, 96, 650),
      WidgetInsulinComparison(
        WidgetInsulinStats(18.0, 8.0, 18.0 / 26.0, 26.0),
        WidgetInsulinStats(16.0, 7.0, 16.0 / 23.0, 23.0),
        WidgetInsulinStats(19.0, 9.0, 19.0 / 28.0, 28.0), 7))
  }

  private fun views(context: Context, options: Bundle, summary: WidgetDailySummary?): RemoteViews =
    GlucoseSummaryWidgetRenderer.build(context, widgetId, options, summary,
      if (summary == null) null else 124, "→", summary?.updatedAtMs)

  /** Renderer preferences are isolated from the installed app, even on a reused test device. */
  private class RenderingContext(base: Context, prefix: String) : ContextWrapper(base) {
    private val scopePrefix = "${prefix}_${UUID.randomUUID()}"
    private val files = mutableSetOf<String>()
    override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
      val isolated = "widget_summary_qa_${scopePrefix}_$name"
      files.add(isolated)
      return baseContext.getSharedPreferences(isolated, mode)
    }
    fun cleanUp() {
      files.forEach { name ->
        // commit waits for queued apply writes; deleting first can let a queued write recreate the file.
        check(baseContext.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit())
        baseContext.deleteSharedPreferences(name)
      }
    }
  }

  private fun render(
    name: String,
    size: Size,
    language: String = "en",
    fontScale: Float = 1f,
    page: SummaryPage = SummaryPage.OVERVIEW,
    refresh: ((Context, Bundle) -> RemoteViews)? = null,
    build: (Context, Bundle) -> RemoteViews,
    verify: (View) -> Unit,
  ) {
    var failure: Throwable? = null
    instrumentation.runOnMainSync {
      try {
        val configuration = Configuration(instrumentation.targetContext.resources.configuration).apply {
          setLocale(Locale.forLanguageTag(language))
          setLayoutDirection(Locale.forLanguageTag(language))
          this.fontScale = fontScale
        }
        val context = RenderingContext(instrumentation.targetContext.createConfigurationContext(configuration), name)
        try {
          GlucoseSummaryWidgetPreferences.show(context, widgetId, page)
          val options = Bundle().apply {
            putInt(android.appwidget.AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, size.widthDp)
            putInt(android.appwidget.AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, size.widthDp)
            putInt(android.appwidget.AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, size.heightDp)
            putInt(android.appwidget.AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, size.heightDp)
          }
          val host = FrameLayout(context).apply { layoutDirection = configuration.layoutDirection }
          val content = build(context, options).apply(context, host)
          host.addView(content)
          refresh?.invoke(context, options)?.reapply(context, content)
          val density = context.resources.displayMetrics.density
          val width = (size.widthDp * density).roundToInt()
          val height = (size.heightDp * density).roundToInt()
          host.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
          host.layout(0, 0, width, height)
          val output = File(instrumentation.targetContext.getExternalFilesDir(null), "widget-summary-qa")
          assertTrue("Cannot create screenshot directory", output.isDirectory || output.mkdirs())
          val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
          host.draw(Canvas(bitmap))
          File(output, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
          bitmap.recycle()
          assertEquals(width, content.width)
          assertEquals(height, content.height)
          verify(content)
          assertGraphicsFit(content)
          assertPrimaryMetricsFit(content, page)
          assertSupportingTextFitsVertically(content)
        } finally { context.cleanUp() }
      } catch (error: Throwable) {
        failure = error
      }
    }
    failure?.let { throw it }
  }

  private fun textViews(view: View): List<TextView> = when (view) {
    is TextView -> if (view.visibility == View.VISIBLE) listOf(view) else emptyList()
    is ViewGroup -> if (view.visibility == View.VISIBLE) (0 until view.childCount).flatMap {
      textViews(view.getChildAt(it))
    } else emptyList()
    else -> emptyList()
  }

  private fun images(view: View): List<ImageView> = when (view) {
    is ImageView -> if (view.visibility == View.VISIBLE) listOf(view) else emptyList()
    is ViewGroup -> if (view.visibility == View.VISIBLE) (0 until view.childCount).flatMap {
      images(view.getChildAt(it))
    } else emptyList()
    else -> emptyList()
  }

  private fun assertGraphicsFit(root: View) {
    val parent = root as ViewGroup
    images(root).filter { it.drawable != null }.forEach { image ->
      val bounds = Rect(0, 0, image.width, image.height)
      parent.offsetDescendantRectToMyCoords(image, bounds)
      assertTrue("Graphic has no visible space: $bounds", image.width > 0 && image.height > 0)
      assertTrue("Graphic clipped by widget: $bounds inside ${root.width}x${root.height}",
        bounds.left >= 0 && bounds.top >= 0 && bounds.right <= root.width && bounds.bottom <= root.height)
      var ancestor = image.parent as? ViewGroup
      while (ancestor != null) {
        val localBounds = Rect(0, 0, image.width, image.height)
        ancestor.offsetDescendantRectToMyCoords(image, localBounds)
        if (ancestor.clipChildren) assertTrue("Graphic clipped by its panel: $localBounds inside ${ancestor.width}x${ancestor.height}",
          localBounds.left >= 0 && localBounds.top >= 0 && localBounds.right <= ancestor.width && localBounds.bottom <= ancestor.height)
        if (ancestor == root) break
        ancestor = ancestor.parent as? ViewGroup
      }
    }
  }

  private fun assertPrimaryMetricsFit(root: View, page: SummaryPage) {
    val parent = root as ViewGroup
    val metrics = when (page) {
      SummaryPage.INSULIN -> listOf(R.id.summary_insulin_total)
      SummaryPage.GLUCOSE, SummaryPage.RANGE ->
        if (root.findViewById<View>(R.id.summary_detail_pair).visibility == View.VISIBLE)
          listOf(R.id.summary_value_1, R.id.summary_value_2, R.id.summary_value_3)
        else listOf(R.id.summary_value_1)
      SummaryPage.OVERVIEW -> if (root.findViewById<View>(R.id.summary_insulin_total) != null)
        listOf(R.id.summary_tir, R.id.summary_insulin_total)
      else listOf(R.id.summary_glucose, R.id.summary_tir, R.id.summary_basal, R.id.summary_bolus)
    }
    metrics.forEach { id ->
      val metric = root.findViewById<TextView>(id)
      val name = root.resources.getResourceEntryName(id)
      val bounds = Rect(0, 0, metric.width, metric.height)
      parent.offsetDescendantRectToMyCoords(metric, bounds)
      assertTrue("$name extends outside widget: $bounds", bounds.left >= 0 && bounds.top >= 0 &&
        bounds.right <= root.width && bounds.bottom <= root.height)
      val layout = metric.layout
      assertTrue("$name has no text layout", layout != null && layout.lineCount > 0)
      assertTrue("$name is vertically clipped", layout.getLineBottom(layout.lineCount - 1) <=
        metric.height - metric.compoundPaddingTop - metric.compoundPaddingBottom)
      for (line in 0 until layout.lineCount) {
        assertEquals("$name is ellipsized", 0, layout.getEllipsisCount(line))
        assertTrue("$name is horizontally clipped", layout.getLineWidth(line) <=
          metric.width - metric.compoundPaddingLeft - metric.compoundPaddingRight + 1)
      }
    }
  }

  private fun assertSupportingTextFitsVertically(root: View) {
    val parent = root as ViewGroup
    listOf(R.id.summary_freshness, R.id.summary_coverage, R.id.summary_basal, R.id.summary_bolus,
      R.id.summary_comparison_title, R.id.summary_glucose).forEach { id ->
      val text = root.findViewById<TextView>(id) ?: return@forEach
      if (text.visibility != View.VISIBLE || text.text.isBlank()) return@forEach
      val name = root.resources.getResourceEntryName(id)
      val bounds = Rect(0, 0, text.width, text.height)
      parent.offsetDescendantRectToMyCoords(text, bounds)
      assertTrue("$name extends vertically outside widget: $bounds", bounds.top >= 0 && bounds.bottom <= root.height)
      val layout = text.layout
      assertTrue("$name has no text layout", layout != null && layout.lineCount > 0)
      assertTrue("$name is vertically clipped", layout.getLineBottom(layout.lineCount - 1) <=
        text.height - text.compoundPaddingTop - text.compoundPaddingBottom)
    }
  }

  private fun assertReadable(root: View, vararg expectedText: String) {
    val visible = textViews(root)
    val allText = visible.joinToString("\n") { it.text.toString() }
    expectedText.forEach { assertTrue("Missing '$it' in $allText", allText.contains(it)) }
    assertFalse("Non-finite metric displayed: $allText", allText.contains("NaN") || allText.contains("Infinity"))
    visible.filter { it.text.isNotBlank() }.forEach { view ->
      val name = if (view.id == View.NO_ID) view.javaClass.simpleName else root.resources.getResourceEntryName(view.id)
      assertTrue("$name has no available width", view.width > 0)
      assertTrue("$name has no available height", view.height > 0)
    }
    expectedText.forEach { expected ->
      assertTrue("Primary metric '$expected' is clipped", visible.filter { it.text.contains(expected) }.any { view ->
        val layout = view.layout
        layout != null && layout.lineCount > 0 && (0 until layout.lineCount).all { layout.getEllipsisCount(it) == 0 } &&
          layout.getLineBottom(layout.lineCount - 1) <= view.height - view.compoundPaddingTop - view.compoundPaddingBottom
      })
    }
  }

  private fun plainText(view: TextView): String = view.text.toString().replace(Regex("\\p{Cf}"), "")

  private fun unitsPattern(units: Int) = Regex("(?<![0-9.])$units(?:\\.0)?\\s*U(?![A-Za-z])")

  /** Visible data must fit its actual panel, not just exist in a hidden RemoteViews child. */
  private fun assertTextFullyVisible(root: View, text: TextView, description: String) {
    assertTrue("$description is hidden", textViews(root).contains(text))
    val layout = text.layout
    assertTrue("$description has no text layout", layout != null && layout.lineCount > 0)
    assertTrue("$description (${text.resources.getResourceEntryName(text.id)}) needs ${layout.getLineBottom(layout.lineCount - 1)} px, has ${text.height - text.compoundPaddingTop - text.compoundPaddingBottom} px", layout.getLineBottom(layout.lineCount - 1) <=
      text.height - text.compoundPaddingTop - text.compoundPaddingBottom)
    for (line in 0 until layout.lineCount) {
      assertEquals("$description is ellipsized", 0, layout.getEllipsisCount(line))
      assertTrue("$description is horizontally clipped", layout.getLineWidth(line) <=
        text.width - text.compoundPaddingLeft - text.compoundPaddingRight + 1)
    }
    var ancestor = text.parent as? ViewGroup
    while (ancestor != null) {
      val bounds = Rect(0, 0, text.width, text.height)
      ancestor.offsetDescendantRectToMyCoords(text, bounds)
      if (ancestor.clipChildren || ancestor == root) {
        assertTrue("$description is clipped by its panel: $bounds inside ${ancestor.width}x${ancestor.height}",
          bounds.left >= 0 && bounds.top >= 0 && bounds.right <= ancestor.width && bounds.bottom <= ancestor.height)
      }
      if (ancestor == root) break
      ancestor = ancestor.parent as? ViewGroup
    }
  }
}
