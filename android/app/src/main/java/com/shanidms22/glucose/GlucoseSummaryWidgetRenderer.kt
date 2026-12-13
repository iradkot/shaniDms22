package com.shanidms22.glucose

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.net.Uri
import android.os.Bundle
import android.text.SpannableString
import android.text.Spanned
import android.text.BidiFormatter
import android.text.TextDirectionHeuristics
import android.text.style.ForegroundColorSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.shanidms22.R
import java.math.BigDecimal
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Date
import kotlin.math.roundToInt

internal enum class WidgetInsulinBasis { RECORDED, ESTIMATED, PARTIAL, BOLUS }
internal data class WidgetInsulinAmount(val value: Double, val basis: WidgetInsulinBasis)
internal data class WidgetInsulinValues(val today: Double, val baseline: Double, val basis: WidgetInsulinBasis)

internal fun widgetInsulinAmount(stats: WidgetInsulinStats?): WidgetInsulinAmount? = when {
  stats?.totalInsulin != null -> WidgetInsulinAmount(stats.totalInsulin, WidgetInsulinBasis.RECORDED)
  stats?.estimatedTotalUnits != null -> WidgetInsulinAmount(stats.estimatedTotalUnits, WidgetInsulinBasis.ESTIMATED)
  stats?.totalBasal != null -> WidgetInsulinAmount(stats.totalBasal + (stats.totalBolus ?: 0.0), WidgetInsulinBasis.PARTIAL)
  stats?.totalBolus != null -> WidgetInsulinAmount(stats.totalBolus, WidgetInsulinBasis.BOLUS)
  else -> null
}

/** Compare total insulin first, while keeping estimates and recorded subtotals explicit. */
internal fun widgetInsulinValues(today: WidgetInsulinStats?, baseline: WidgetInsulinStats?): WidgetInsulinValues? {
  if (today == null || baseline == null) return null
  if (today.totalInsulin != null && baseline.totalInsulin != null)
    return WidgetInsulinValues(today.totalInsulin, baseline.totalInsulin, WidgetInsulinBasis.RECORDED)
  val todayTotal = today.totalInsulin ?: today.estimatedTotalUnits
  val baselineTotal = baseline.totalInsulin ?: baseline.estimatedTotalUnits
  if (todayTotal != null && baselineTotal != null) return WidgetInsulinValues(todayTotal, baselineTotal, WidgetInsulinBasis.ESTIMATED)
  // The same coverage percentage can describe entirely different recorded spans.
  // Incomplete subtotals cannot establish a change in total delivered insulin.
  if (today.totalBolus != null && baseline.totalBolus != null)
    return WidgetInsulinValues(today.totalBolus, baseline.totalBolus, WidgetInsulinBasis.BOLUS)
  return null
}

internal fun widgetInsulinComparison(today: WidgetInsulinStats?, baseline: WidgetInsulinStats?): Pair<Double, Double>? =
  widgetInsulinValues(today, baseline)?.let { it.today to it.baseline }

/** Only launcher presentation preferences; account changes never overwrite the chosen comparison. */
internal object GlucoseSummaryWidgetPreferences {
  private fun prefs(context: Context) = context.getSharedPreferences("glucose_summary_widget_ui_v1", Context.MODE_PRIVATE)
  fun isWeek(context: Context, widgetId: Int): Boolean = prefs(context).getBoolean("week_$widgetId", false)
  fun page(context: Context, widgetId: Int): SummaryPage {
    val name = prefs(context).getString("page_$widgetId", null)
    return SummaryPage.entries.firstOrNull { it.name == name } ?: SummaryPage.OVERVIEW
  }
  fun show(context: Context, widgetId: Int, page: SummaryPage) {
    prefs(context).edit().putString("page_$widgetId", page.name).apply()
  }
  fun toggle(context: Context, widgetId: Int) {
    prefs(context).edit().putBoolean("week_$widgetId", !isWeek(context, widgetId)).apply()
  }
  fun remove(context: Context, widgetIds: IntArray) {
    val editor = prefs(context).edit()
    widgetIds.forEach { editor.remove("week_$it").remove("page_$it") }
    editor.apply()
  }
  fun restore(context: Context, oldIds: IntArray, newIds: IntArray) {
    val choices = oldIds.map { isWeek(context, it) }
    val editor = prefs(context).edit()
    oldIds.forEach { editor.remove("week_$it").remove("page_$it") }
    newIds.zip(choices).forEach { (id, week) -> editor.putBoolean("week_$id", week) }
    editor.apply()
  }
}

/** Native text remains selectable by accessibility services; bitmaps contain only visual geometry. */
internal object GlucoseSummaryWidgetRenderer {
  private val teal = Color.rgb(104, 223, 199)
  private val violet = Color.rgb(190, 167, 255)
  private val lowColor = Color.rgb(255, 148, 163)
  private val highColor = Color.rgb(244, 194, 118)
  private val track = Color.rgb(48, 66, 90)
  private val muted = Color.rgb(166, 183, 204)
  private const val MISSING = "—"

  fun build(
    context: Context,
    widgetId: Int,
    options: Bundle?,
    summary: WidgetDailySummary?,
    glucose: Int?,
    trend: String,
    glucoseTimestampMs: Long?,
    forecast: WidgetSummaryForecast? = null,
  ): RemoteViews {
    val height = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 250)?.takeIf { it > 0 } ?: 250
    val width = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 280)?.takeIf { it > 0 } ?: 280
    val compact = height < 200 || width < 230
    val page = if (compact) SummaryPage.OVERVIEW else GlucoseSummaryWidgetPreferences.page(context, widgetId)
    val views = RemoteViews(context.packageName, when {
      compact -> R.layout.glucose_widget_compact
      page == SummaryPage.OVERVIEW -> R.layout.glucose_widget
      page == SummaryPage.INSULIN -> R.layout.glucose_widget_insulin
      else -> R.layout.glucose_widget_detail
    })
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    fun navigate(id: Int, destination: SummaryPage) {
      val intent = Intent(context, GlucoseWidgetProvider::class.java)
        .setAction(GlucoseWidgetProvider.ACTION_SHOW_PAGE)
        .setData(Uri.parse("shanidms22://summary-widget/$widgetId/${destination.name}"))
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
      views.setOnClickPendingIntent(id, PendingIntent.getBroadcast(context, widgetId, intent, flags))
    }
    val graph = WidgetDestination.DAY_GRAPH.pending(context, widgetId)
    val daily = WidgetDestination.DAILY_OVERVIEW.pending(context, widgetId)
    views.setOnClickPendingIntent(R.id.glucose_widget_root, if (page == SummaryPage.GLUCOSE) graph else daily)
    if (compact) views.setOnClickPendingIntent(R.id.summary_glucose, graph)
    val fontScale = context.resources.configuration.fontScale.coerceAtLeast(1f)
    if (page != SummaryPage.OVERVIEW) {
      navigate(R.id.summary_close, SummaryPage.OVERVIEW)
      views.setTextViewTextSize(R.id.summary_detail_title, TypedValue.COMPLEX_UNIT_SP,
        minOf(18f, width * .068f / fontScale))
      views.setTextViewTextSize(R.id.summary_close, TypedValue.COMPLEX_UNIT_SP, 24f / fontScale)
    }
    val range = summary?.range
    val stats = summary?.insulin?.today
    val week = GlucoseSummaryWidgetPreferences.isWeek(context, widgetId)
    val baseline = if (week) summary?.insulin?.weekAverage else summary?.insulin?.yesterday
    val now = System.currentTimeMillis()
    val freshness = freshness(context, glucoseTimestampMs, now)
    val stale = glucoseTimestampMs == null || !widgetTimestampIsFresh(glucoseTimestampMs, now)
    val glucoseClock = glucoseTimestampMs?.takeIf { it > 0 }?.let {
      val pattern = if (widgetStartOfDayMs(it) == widgetStartOfDayMs(now)) "HH:mm" else "dd/MM HH:mm"
      SimpleDateFormat(pattern, context.resources.configuration.locales[0]).format(Date(it))
    }
    val visibleGlucoseTime = if (glucoseClock == null) context.getString(R.string.summary_waiting) else context.getString(
      if (stale) R.string.summary_glucose_clock_stale else R.string.summary_glucose_clock, glucoseClock,
    )
    val summaryStale = summary == null || now - summary.updatedAtMs > 20 * 60_000L
    val number = NumberFormat.getNumberInstance(context.resources.configuration.locales[0]).apply {
      minimumFractionDigits = 1
      maximumFractionDigits = 1
    }
    fun ltrToken(value: String): String = BidiFormatter.getInstance(isRtl(context)).unicodeWrap(value, TextDirectionHeuristics.LTR)
    fun rounded(value: Double) = BigDecimal.valueOf(value).setScale(1, number.roundingMode)
    fun amount(value: Double?): String = value?.takeIf { it.isFinite() && it >= 0 }?.let { number.format(rounded(it)) } ?: MISSING
    fun unit(value: Double?): String = ltrToken(context.getString(R.string.summary_units, amount(value)))
    fun approximate(value: Double?): String = ltrToken("≈${context.getString(R.string.summary_units, amount(value))}")
    fun percent(value: Int?): String = ltrToken(value?.let { "$it%" } ?: MISSING)
    val selectedAmount = widgetInsulinAmount(stats)
    val estimated = selectedAmount?.basis == WidgetInsulinBasis.ESTIMATED
    val partial = selectedAmount?.basis == WidgetInsulinBasis.PARTIAL
    val todayTotal = stats?.totalInsulin ?: stats?.estimatedTotalUnits
    val totalMissing = stats != null && todayTotal == null
    val basalComplete = stats?.totalBasal != null && stats.basalCoveragePercent == 100.0
    val estimatedBasal = !basalComplete && stats?.estimatedBasalUnits != null
    val displayBasal = if (estimatedBasal) stats?.estimatedBasalUnits else stats?.totalBasal
    val basalShare = displayBasal?.takeIf { todayTotal != null && todayTotal > 0 }
      ?.let { (it / todayTotal!! * 100).roundToInt().coerceIn(0, 100) }
    val bolusShare = basalShare?.let { 100 - it }
    val basalCoverage = stats?.basalCoveragePercent?.let {
      // Fractional gaps and upload delays must not be rounded into complete coverage.
      ltrToken(if (it < 100 && it.roundToInt() == 100) "<100%" else "${it.roundToInt()}%")
    } ?: MISSING
    val basalLabel = when {
      estimatedBasal -> context.getString(R.string.summary_basal_estimated,
        approximate(displayBasal))
      stats?.totalBasal == null -> context.getString(R.string.summary_basal_missing)
      !basalComplete -> context.getString(R.string.summary_basal_partial, unit(stats.totalBasal))
      basalShare == null -> context.getString(R.string.summary_basal_amount, unit(stats.totalBasal))
      else -> context.getString(R.string.summary_basal, unit(stats.totalBasal), percent(basalShare))
    }
    val comparison = widgetInsulinValues(stats, baseline)
    val comparedToday = comparison?.today
    val comparedBaseline = comparison?.baseline
    val comparingBolus = comparison?.basis == WidgetInsulinBasis.BOLUS
    val rangeDescription = if (range != null) context.getString(
      R.string.summary_range_description, percent(range.inRangePercent), percent(range.lowPercent), percent(range.highPercent),
      summary.low, summary.high, range.coveragePercent,
    ) else context.getString(R.string.summary_no_today_data)
    val insulinDescription = if (estimated) context.getString(
      R.string.summary_insulin_estimated_description, amount(todayTotal), amount(displayBasal), amount(stats?.totalBolus), amount(stats?.totalBasal), basalCoverage,
    ) else if (estimatedBasal) context.getString(
      R.string.summary_basal_estimate_description, unit(displayBasal), unit(stats?.totalBasal), basalCoverage,
    ) else if (stats != null && todayTotal != null) context.getString(
      R.string.summary_insulin_description, amount(todayTotal), amount(stats.totalBasal), percent(basalShare), amount(stats.totalBolus), percent(bolusShare),
    ) else if (stats != null) context.getString(
      R.string.summary_insulin_partial_description, amount(stats.totalBolus), amount(stats.totalBasal), basalCoverage,
    ) else context.getString(R.string.summary_waiting)
    val headline = if (estimated) approximate(todayTotal) else unit(todayTotal)
    val glucoseDescription = context.getString(
      R.string.summary_glucose_description, glucose?.toString() ?: MISSING, trendDescription(context, trend), freshness,
    )
    if (!compact && page != SummaryPage.INSULIN) {
      val overview = WidgetSummaryOverview(context, views, width, height, summary, now)
      if (page != SummaryPage.RANGE) {
        overview.glucose(page, glucose, glucoseTimestampMs, glucoseClock, age(context, glucoseTimestampMs, now),
          trendDescription(context, trend), glucoseDescription, forecast, trend)
      }
      if (page != SummaryPage.GLUCOSE) {
        overview.distribution(page, rangeDescription)
        views.setImageViewBitmap(if (page == SummaryPage.RANGE) R.id.summary_detail_bar else R.id.summary_range_ring,
          rangeBar(range, isRtl(context)))
      }
      if (page == SummaryPage.OVERVIEW) {
        overview.insulin(week, baseline, ::unit, basalCoverage, estimatedBasal, headline, insulinDescription)
        overview.sizeOverview()
        views.setOnClickPendingIntent(R.id.summary_glucose_panel, graph)
        views.setOnClickPendingIntent(R.id.summary_range_panel, daily)
        views.setOnClickPendingIntent(R.id.summary_insulin_panel, daily)
        navigate(R.id.summary_glucose_more, SummaryPage.GLUCOSE)
        navigate(R.id.summary_range_more, SummaryPage.RANGE)
        navigate(R.id.summary_chevron, SummaryPage.INSULIN)
      }
      return views
    }

    val comparisonLabel = context.getString(if (week) R.string.summary_week_average else R.string.summary_yesterday)
    val comparisonTitle = context.getString(when {
      comparison?.basis == WidgetInsulinBasis.ESTIMATED && week -> R.string.summary_compare_estimated_week
      comparison?.basis == WidgetInsulinBasis.ESTIMATED -> R.string.summary_compare_estimated_yesterday
      comparison?.basis == WidgetInsulinBasis.PARTIAL && week -> R.string.summary_compare_partial_week
      comparison?.basis == WidgetInsulinBasis.PARTIAL -> R.string.summary_compare_partial_yesterday
      comparingBolus && week -> R.string.summary_compare_bolus_week
      comparingBolus -> R.string.summary_compare_bolus_yesterday
      week -> R.string.summary_compare_week
      else -> R.string.summary_compare_yesterday
    })
    val delta = if (comparedToday != null && comparedBaseline != null) {
      // Use the same displayed precision for both amounts and the change.
      val difference = rounded(comparedToday) - rounded(comparedBaseline)
      val sign = when (difference.signum()) {
        1 -> "+"
        -1 -> "−"
        else -> ""
      }
      ltrToken(context.getString(R.string.summary_units, sign + number.format(difference.abs())))
    } else MISSING

    val summaryTime = summary?.updatedAtMs?.let { SimpleDateFormat("HH:mm", context.resources.configuration.locales[0]).format(Date(it)) } ?: MISSING
    val summaryWindow = ltrToken("00:00–$summaryTime")
    if (compact) {
      val arrow = if (stale) "" else " ${trend.ifBlank { "•" }}"
      views.setTextViewText(R.id.summary_glucose, "${glucose ?: MISSING}$arrow")
      views.setTextColor(R.id.summary_glucose, if (stale) muted else Color.rgb(243, 247, 255))
      views.setContentDescription(R.id.summary_glucose, glucoseDescription)
      views.setTextViewText(R.id.summary_tir, percent(range?.inRangePercent))
      views.setTextColor(R.id.summary_tir, if (range == null) muted else teal)
      views.setContentDescription(R.id.summary_range_panel, rangeDescription)
      views.setImageViewBitmap(R.id.summary_range_ring, rangeBar(range, isRtl(context)))
      val coverage = if (range == null) context.getString(R.string.summary_no_today_data) else context.getString(
        if (summaryStale) R.string.summary_coverage_stale else R.string.summary_coverage_short, range.coveragePercent, summaryTime,
      )
      views.setTextViewText(R.id.summary_coverage, coverage)
      views.setContentDescription(R.id.summary_coverage, "$coverage. ${freshness(context, summary?.updatedAtMs, now)}")
      views.setTextColor(R.id.summary_coverage, if (range != null && (range.coveragePercent < 70 || summaryStale)) highColor else muted)
    }
    if (todayTotal != null) views.setImageViewBitmap(R.id.summary_insulin_split,
      insulinBar(displayBasal, stats?.totalBolus, todayTotal, isRtl(context)))
    views.setViewVisibility(R.id.summary_insulin_split, if (todayTotal == null) View.GONE else View.VISIBLE)
    views.setContentDescription(R.id.summary_insulin_split, insulinDescription)
    views.setTextViewText(R.id.summary_insulin_total, when {
      compact && estimated -> context.getString(R.string.summary_estimated_compact, headline)
      compact && totalMissing -> context.getString(R.string.summary_total_unavailable_compact)
      else -> headline
    })
    views.setContentDescription(R.id.summary_insulin_total, insulinDescription)
    views.setTextViewText(R.id.summary_comparison_title, if (compact) context.getString(
      R.string.summary_compare_compact_values, when (comparison?.basis) {
        WidgetInsulinBasis.ESTIMATED -> context.getString(R.string.summary_estimated_label, comparisonLabel)
        WidgetInsulinBasis.PARTIAL -> context.getString(R.string.summary_partial_label, comparisonLabel)
        WidgetInsulinBasis.BOLUS -> context.getString(R.string.summary_bolus_label, comparisonLabel)
        else -> comparisonLabel
      }, unit(comparedBaseline),
    ) else comparisonTitle)
    views.setContentDescription(R.id.summary_comparison_button, context.getString(
      R.string.summary_comparison_description, amount(comparedToday), comparisonTitle, amount(comparedBaseline), delta,
    ))

    if (compact) {
      // Keep the distribution bar visible in legacy 110dp widgets with enlarged system text.
      if (height <= 120 && context.resources.configuration.fontScale > 1.15f) {
        views.setTextViewTextSize(R.id.summary_tir, TypedValue.COMPLEX_UNIT_SP, 22f)
      }
      val splitText = if (totalMissing) context.getString(
        if (partial) R.string.summary_partial_compact else R.string.summary_bolus_compact, unit(selectedAmount?.value))
        else if (todayTotal == null) basalLabel
        else context.getString(R.string.summary_split_compact, percent(basalShare), percent(bolusShare))
      val split = splitText.indexOf('·')
      val legend = SpannableString(splitText)
      if (split >= 0) {
        legend.setSpan(ForegroundColorSpan(teal), 0, split, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        legend.setSpan(ForegroundColorSpan(if (todayTotal == null) highColor else violet), split + 1, legend.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      views.setTextViewText(R.id.summary_compact_split_legend, legend)
      views.setTextViewText(R.id.summary_day, if (glucoseClock == null || stale) visibleGlucoseTime else context.getString(R.string.summary_compact_clock, glucoseClock))
      views.setTextViewTextSize(R.id.summary_compact_split_legend, TypedValue.COMPLEX_UNIT_SP, if (width < 210 || todayTotal == null) 8f else 10f)
    } else {
      views.setTextViewText(R.id.summary_detail_title, context.getString(R.string.summary_insulin))
      views.setTextViewText(R.id.summary_comparison_delta, delta)
      views.setTextViewText(R.id.summary_insulin_title, context.getString(when {
        estimated -> R.string.summary_estimate_total
        todayTotal == null -> R.string.summary_missing_total
        else -> R.string.summary_recorded_total
      }))
      views.setTextViewText(R.id.summary_insulin_window, if (summary != null) summaryWindow else MISSING)
      views.setTextColor(R.id.summary_insulin_total, if (todayTotal == null) muted else Color.rgb(243, 248, 255))
      val basalTitle = when {
        estimatedBasal && !estimated -> R.string.summary_basal_only_estimate
        !estimatedBasal && stats?.totalBasal != null && !basalComplete -> R.string.summary_basal_incomplete
        else -> R.string.summary_basal_title
      }
      val basalValue = if (estimatedBasal) approximate(displayBasal)
        else unit(displayBasal)
      views.setTextViewText(R.id.summary_basal, widgetDoseText(context.getString(basalTitle), basalValue, basalShare?.let(::percent)))
      views.setTextViewText(R.id.summary_bolus, widgetDoseText(context.getString(R.string.summary_bolus_title),
        unit(stats?.totalBolus), bolusShare?.let(::percent)))
      views.setViewVisibility(R.id.summary_insulin_coverage, if (!basalComplete && stats != null) View.VISIBLE else View.GONE)
      views.setTextViewText(R.id.summary_insulin_coverage, if (estimatedBasal) context.getString(
        R.string.summary_recorded_basal_coverage, unit(stats?.totalBasal), basalCoverage)
        else if (partial && totalMissing) context.getString(
        R.string.summary_recorded_coverage, unit(selectedAmount?.value), basalCoverage)
        else context.getString(R.string.summary_basal_coverage, basalCoverage))
      fun comparisonAmount(day: WidgetInsulinStats?, value: Double?) =
        if (comparison?.basis == WidgetInsulinBasis.ESTIMATED && day?.totalInsulin == null) approximate(value) else unit(value)
      val todayText = comparisonAmount(stats, comparedToday)
      val baselineText = comparisonAmount(baseline, comparedBaseline)
      val showComparisonBars = height >= 270 && comparison != null
      views.sizeInsulinDetail(width, height, fontScale, showComparisonBars)
      views.setTextViewText(R.id.summary_comparison_hint, when {
        comparison == null -> context.getString(R.string.summary_compare_unavailable)
        !showComparisonBars -> context.getString(R.string.summary_compare_values, todayText, baselineText)
        else -> context.getString(R.string.summary_compare_until, summaryWindow)
      })
      views.setViewVisibility(R.id.summary_comparison_bars, if (showComparisonBars) View.VISIBLE else View.GONE)
      views.setTextViewText(R.id.summary_today_value, todayText)
      views.setTextViewText(R.id.summary_baseline_label, comparisonLabel)
      views.setTextViewText(R.id.summary_baseline_value, baselineText)
      val maximum = maxOf(comparedToday ?: 0.0, comparedBaseline ?: 0.0)
      views.setImageViewBitmap(R.id.summary_today_bar, comparisonBar(comparedToday, maximum, Color.rgb(210, 225, 248), isRtl(context)))
      views.setImageViewBitmap(R.id.summary_baseline_bar, comparisonBar(comparedBaseline, maximum, Color.rgb(128, 151, 184), isRtl(context)))
    }
    val toggle = Intent(context, GlucoseWidgetProvider::class.java)
      .setAction(GlucoseWidgetProvider.ACTION_CYCLE_COMPARISON)
      .setData(Uri.parse("shanidms22://summary-widget/$widgetId/comparison"))
      .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
    views.setOnClickPendingIntent(R.id.summary_comparison_button, PendingIntent.getBroadcast(context, widgetId, toggle, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
    return views
  }

  private fun isRtl(context: Context) = context.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL

  private fun age(context: Context, timestamp: Long?, now: Long): String {
    if (timestamp == null || timestamp <= 0) return context.getString(R.string.summary_waiting)
    val minutes = ((now - timestamp).coerceAtLeast(0) / 60_000).toInt()
    return when {
      minutes < 1 -> context.getString(R.string.summary_live)
      minutes < 60 -> context.getString(R.string.summary_minutes_ago, minutes)
      else -> context.getString(R.string.summary_hours_ago, minutes / 60)
    }
  }

  internal fun freshness(context: Context, timestamp: Long?, now: Long): String {
    if (timestamp == null || timestamp <= 0) return context.getString(R.string.summary_waiting)
    return context.getString(if (widgetTimestampIsFresh(timestamp, now)) R.string.summary_fresh else R.string.summary_stale,
      age(context, timestamp, now))
  }

  internal fun trendDescription(context: Context, trend: String): String = context.getString(when (GlucoseDirection.fromSymbol(trend)) {
    GlucoseDirection.DOUBLE_UP -> R.string.summary_trend_double_up
    GlucoseDirection.UP -> R.string.summary_trend_up
    GlucoseDirection.SLIGHT_UP -> R.string.summary_trend_slight_up
    GlucoseDirection.FLAT -> R.string.summary_trend_flat
    GlucoseDirection.SLIGHT_DOWN -> R.string.summary_trend_slight_down
    GlucoseDirection.DOWN -> R.string.summary_trend_down
    GlucoseDirection.DOUBLE_DOWN -> R.string.summary_trend_double_down
    null -> R.string.summary_trend_unknown
  })

  private fun rangeBar(range: WidgetDailyRange?, rtl: Boolean): Bitmap = segmentedBar(
    if (range == null) emptyList() else listOf(range.lowPercent.toDouble() to lowColor, range.inRangePercent.toDouble() to teal, range.highPercent.toDouble() to highColor),
    100.0, rtl,
  )

  private fun insulinBar(basal: Double?, bolus: Double?, total: Double, rtl: Boolean): Bitmap = segmentedBar(
    listOfNotNull(basal?.let { it to teal }, bolus?.let { it to violet }), total, rtl,
  )

  private fun comparisonBar(value: Double?, maximum: Double, color: Int, rtl: Boolean): Bitmap =
    segmentedBar(if (value == null) emptyList() else listOf(value to color), maximum, rtl)

  private fun segmentedBar(segments: List<Pair<Double, Int>>, maximum: Double, rtl: Boolean): Bitmap {
    val bitmap = Bitmap.createBitmap(600, 20, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = track }
    val bounds = RectF(0f, 0f, 600f, 20f)
    canvas.drawRoundRect(bounds, 10f, 10f, paint)
    if (!maximum.isFinite() || maximum <= 0) return bitmap
    canvas.clipPath(Path().apply { addRoundRect(bounds, 10f, 10f, Path.Direction.CW) })
    var cursor = 0f
    segments.forEach { (value, color) ->
      val width = ((if (value.isFinite()) value else 0.0).coerceAtLeast(0.0) / maximum * 600).toFloat()
      if (width > 0) {
        paint.color = color
        val end = (cursor + width).coerceAtMost(600f)
        canvas.drawRect(if (rtl) 600f - end else cursor, 0f, if (rtl) 600f - cursor else end, 20f, paint)
        cursor = end
      }
    }
    return bitmap
  }
}
