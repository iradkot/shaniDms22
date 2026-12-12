package com.shanidms22.glucose

import android.content.Context
import android.graphics.Color
import android.text.BidiFormatter
import android.text.TextDirectionHeuristics
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.shanidms22.R
import java.text.SimpleDateFormat
import java.util.Date

internal enum class SummaryPage { OVERVIEW, GLUCOSE, RANGE, INSULIN }

/** Presentation of the three tappable rows. Only measured CGM contributes to the range. */
internal class WidgetSummaryOverview(
  private val context: Context,
  private val views: RemoteViews,
  private val width: Int,
  private val height: Int,
  private val summary: WidgetDailySummary?,
  private val now: Long,
) {
  private val clock = SimpleDateFormat("HH:mm", context.resources.configuration.locales[0])
  private val rtl = context.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL
  private val chevron = if (rtl) "‹" else "›"
  private val muted = Color.rgb(173, 190, 209)
  private val amber = Color.rgb(255, 202, 115)
  private val violet = Color.rgb(193, 172, 254)
  private val range = summary?.range
  private val oldSummary = summary == null || now - summary.updatedAtMs > 20 * 60_000L
  private val until = summary?.let { time(it.updatedAtMs) } ?: "—"
  private val window = summary?.let { ltr("00:00–${clock.format(Date(it.updatedAtMs))}") }
  private val coverage = if (range == null) context.getString(R.string.summary_no_range) else
    context.getString(if (oldSummary) R.string.summary_old_coverage else R.string.summary_cgm_coverage, range.coveragePercent)
  private val thresholds = summary?.let { it.low to it.high } ?: GlucoseWidgetUpdater.getRangeThresholds(context)
  private val target = ltr("${thresholds.first}–${thresholds.second}")
  private val scale = context.resources.configuration.fontScale.coerceAtLeast(1f)

  private fun ltr(value: String) = BidiFormatter.getInstance(rtl).unicodeWrap(value, TextDirectionHeuristics.LTR)
  private fun time(ms: Long) = ltr(clock.format(Date(ms)))
  private fun percent(value: Int?) = value?.let { ltr("$it%") } ?: "—"
  private fun text(id: Int, value: String) = views.setTextViewText(id, value)
  private fun color(id: Int, value: Int) = views.setTextColor(id, value)
  private fun show(id: Int, visible: Boolean) = views.setViewVisibility(id, if (visible) View.VISIBLE else View.GONE)
  private fun size(id: Int, sp: Float) = views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, sp)

  fun glucose(
    page: SummaryPage, value: Int?, timestamp: Long?, glucoseClock: String?, age: String,
    trend: String, description: String, forecast: WidgetSummaryForecast?,
  ) {
    val fresh = value != null && timestamp != null && widgetTimestampIsFresh(timestamp, now)
    val pair = forecast?.takeIf { fresh && it.first.ts > now && it.second.ts > it.first.ts }
    val measured = value?.toString() ?: "—"
    val stamp = glucoseClock?.let { context.getString(R.string.summary_glucose_clock, ltr(it)) }
      ?: context.getString(R.string.summary_waiting)
    val status = when {
      value != null && timestamp != null && !fresh -> context.getString(R.string.summary_old_reading)
      else -> context.getString(R.string.summary_no_loop)
    }
    val forecastDescription = pair?.let {
      context.getString(R.string.summary_forecast_description, time(it.first.ts), it.first.sgv, time(it.second.ts), it.second.sgv)
    } ?: status
    if (page == SummaryPage.GLUCOSE) {
      text(R.id.summary_detail_title, context.getString(R.string.summary_cgm_detail))
      show(R.id.summary_detail_bar, false)
      row(0, stamp, ltr("$measured mg/dL"))
      row(1, context.getString(R.string.summary_trend_label), trend)
      if (pair != null) {
        listOf(pair.first, pair.second).forEachIndexed { index, point ->
          row(index + 2, context.getString(R.string.summary_forecast_at, time(point.ts)), ltr("${point.sgv} mg/dL"), violet)
        }
      } else {
        row(2, context.getString(R.string.summary_loop), "—", muted)
      }
      show(R.id.summary_row_4, pair != null)
      text(R.id.summary_detail_footer, if (fresh) age else status)
      color(R.id.summary_detail_footer, if (fresh) muted else amber)
      return
    }
    views.setContentDescription(R.id.summary_glucose_panel, "$description $forecastDescription")
    text(R.id.summary_glucose, measured)
    color(R.id.summary_glucose, if (fresh) Color.rgb(243, 248, 255) else muted)
    text(R.id.summary_freshness, stamp)
    color(R.id.summary_freshness, if (fresh) muted else amber)
    show(R.id.summary_forecast_pair, pair != null)
    show(R.id.summary_glucose_status, pair == null && value != null && timestamp != null)
    text(R.id.summary_forecast_title, if (pair == null) status else context.getString(R.string.summary_loop))
    color(R.id.summary_forecast_title, when { !fresh -> amber; pair == null -> muted; else -> violet })
    text(R.id.summary_glucose_status, age)
    text(R.id.summary_forecast_chevron, chevron)
    // Target clocks remain unambiguous even when the launcher delays its next update.
    // Add offsets only when the prediction and CGM timestamps share a displayed minute.
    val aligned = pair != null && timestamp != null &&
      (pair.first.ts - WIDGET_FORECAST_STEP_MS) / 60_000L == timestamp / 60_000L
    fun targetLabel(point: WidgetForecastPoint?, minutes: Int) = when {
      point == null -> ""
      aligned -> context.getString(R.string.summary_offset, minutes, time(point.ts))
      else -> time(point.ts)
    }
    text(R.id.summary_forecast_first, pair?.first?.sgv?.toString().orEmpty())
    text(R.id.summary_forecast_second, pair?.second?.sgv?.toString().orEmpty())
    text(R.id.summary_first_time, targetLabel(pair?.first, 5))
    text(R.id.summary_second_time, targetLabel(pair?.second, 10))
  }

  fun distribution(page: SummaryPage, description: String) {
    if (page == SummaryPage.RANGE) {
      text(R.id.summary_detail_title, context.getString(R.string.summary_time_in_range))
      show(R.id.summary_detail_bar, true)
      show(R.id.summary_row_4, false)
      row(0, context.getString(R.string.summary_low_label) + " · " + ltr("<${thresholds.first} mg/dL"),
        percent(range?.lowPercent), Color.rgb(255, 148, 163))
      row(1, context.getString(R.string.summary_target_label, target) + " mg/dL",
        percent(range?.inRangePercent), Color.rgb(104, 223, 199))
      row(2, context.getString(R.string.summary_high_label) + " · " + ltr(">${thresholds.second} mg/dL"),
        percent(range?.highPercent), amber)
      text(R.id.summary_detail_footer, window?.let { "$it · $coverage" } ?: coverage)
      color(R.id.summary_detail_footer, if (oldSummary) amber else muted)
      return
    }
    views.setContentDescription(R.id.summary_range_panel, description)
    text(R.id.summary_window, window.orEmpty())
    text(R.id.summary_coverage, coverage)
    color(R.id.summary_coverage, if (oldSummary || (range?.coveragePercent ?: 0) < 70) amber else muted)
    text(R.id.summary_low, percent(range?.lowPercent))
    text(R.id.summary_high, percent(range?.highPercent))
    text(R.id.summary_tir, percent(range?.inRangePercent))
    text(R.id.summary_in_range, context.getString(R.string.summary_target_label, target))
  }

  fun insulin(
    week: Boolean, baseline: WidgetInsulinStats?, unit: (Double?) -> String, coverageText: String,
    estimated: Boolean, total: String, description: String,
  ) {
    val today = summary?.insulin?.today
    val bolusBaseline = baseline?.totalBolus
    val prior = when {
      today?.totalBolus == null || bolusBaseline == null -> context.getString(R.string.summary_no_comparison)
      week -> context.getString(R.string.summary_overview_week, unit(bolusBaseline), until)
      else -> context.getString(R.string.summary_overview_baseline, unit(bolusBaseline), context.getString(R.string.summary_yesterday).lowercase(context.resources.configuration.locales[0]), until)
    }
    val basal = if (estimated) today?.estimatedBasalUnits else today?.totalBasal
    val basalAmount = if (estimated) "≈${unit(basal)}" else unit(basal)
    text(R.id.summary_bolus, context.getString(R.string.summary_bolus_compact, unit(today?.totalBolus)))
    text(R.id.summary_bolus_baseline, prior)
    text(R.id.summary_basal, context.getString(R.string.summary_basal_amount, basalAmount))
    text(R.id.summary_basal_status, when {
      estimated -> context.getString(R.string.summary_estimated_compact, total)
      today?.totalInsulin != null -> context.getString(R.string.summary_overview_total, total)
      today?.totalBasal == null -> context.getString(R.string.summary_no_basal)
      else -> context.getString(R.string.summary_overview_partial, coverageText)
    })
    color(R.id.summary_basal_status, if (today?.totalInsulin == null) amber else muted)
    text(R.id.summary_chevron, chevron)
    views.setContentDescription(R.id.summary_insulin_panel, "$description $prior")
  }

  fun sizeOverview() {
    // Keep the three rows in proportion on resized launchers, reserving enough room for large text.
    val dimension = minOf(width.toFloat(), height * 1.315f, 420f)
    val caption = (dimension * .032f).coerceIn(9f, 13f).coerceAtMost(dimension * .035f / scale)
    val metric = dimension / scale
    size(R.id.summary_glucose, metric * .14f)
    size(R.id.summary_glucose_units, metric * .039f)
    size(R.id.summary_day, metric * .041f)
    size(R.id.summary_tir, metric * .073f)
    for (id in intArrayOf(R.id.summary_low, R.id.summary_high, R.id.summary_forecast_first,
      R.id.summary_forecast_second, R.id.summary_forecast_chevron)) size(id, metric * .059f)
    for (id in intArrayOf(R.id.summary_bolus, R.id.summary_basal)) size(id, metric * .043f)
    for (id in intArrayOf(R.id.summary_first_time, R.id.summary_second_time)) {
      size(id, minOf(caption, dimension * .031f / scale))
    }
    for (id in intArrayOf(R.id.summary_freshness, R.id.summary_forecast_title,
      R.id.summary_glucose_status, R.id.summary_coverage, R.id.summary_window,
      R.id.summary_low_label, R.id.summary_high_label, R.id.summary_in_range,
      R.id.summary_basal_status, R.id.summary_bolus_baseline)) size(id, caption)
  }

  private fun row(index: Int, label: String, value: String, tint: Int = Color.rgb(243, 248, 255)) {
    val labelId = intArrayOf(R.id.summary_label_1, R.id.summary_label_2, R.id.summary_label_3, R.id.summary_label_4)[index]
    val valueId = intArrayOf(R.id.summary_value_1, R.id.summary_value_2, R.id.summary_value_3, R.id.summary_value_4)[index]
    text(labelId, label)
    text(valueId, value)
    color(valueId, tint)
    size(labelId, minOf(14f, width * .046f / scale))
    size(valueId, minOf(16f, width * .05f / scale))
  }
}
