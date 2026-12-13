package com.shanidms22.glucose

import android.animation.ValueAnimator
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.shanidms22.R
import java.text.SimpleDateFormat
import java.util.Date
import kotlin.math.roundToInt

/** Only the time plot and the label pinned to its last dot need a bitmap. */
internal object GlucoseGraphWidgetRenderer {
  fun build(
    context: Context, widgetId: Int, options: Bundle?, data: WidgetGraphData, hours: Int, previousHours: Int? = null,
  ): RemoteViews {
    val landscape = context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    fun dimension(min: String, max: String, useMax: Boolean, fallback: Int): Int {
      fun read(key: String) = options?.getInt(key)?.takeIf { it > 0 }
      return (if (useMax) read(max) else read(min)) ?: read(min) ?: read(max) ?: fallback
    }
    val width = dimension(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, landscape, 320)
    val height = dimension(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, !landscape, 150)
    val now = System.currentTimeMillis()
    val window = data.window(hours, now)
    val views = RemoteViews(context.packageName, R.layout.glucose_graph_widget)
    val density = context.resources.displayMetrics.density
    val font = minOf(width / 29f, height / 13f).coerceIn(9f, 14f)
    fun px(dp: Float) = (dp * density).roundToInt()
    fun size(id: Int, dp: Float) = views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_PX, dp * density)
    val clock = SimpleDateFormat("HH:mm", context.resources.configuration.locales[0])
    val description = if (window == null) context.getString(R.string.summary_waiting) else context.getString(
      R.string.summary_glucose_description, window.current.sgv.toString(),
      GlucoseSummaryWidgetRenderer.trendDescription(context, if (window.fresh) data.trend else ""),
      GlucoseSummaryWidgetRenderer.freshness(context, data.timestamp, now),
    )
    // Only a user-initiated range change gets a one-shot animation. Regular syncs and
    // rebinds remove the transient layer, including when switching accounts.
    views.removeAllViews(R.id.graph_transition)
    val zoom = if (previousHours != null && previousHours != hours && window != null &&
      window.observations.size > 1 && (Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled())) {
      zoomLayout(previousHours, hours)
    } else null
    val plot = drawWidgetGraph(context, data, window, hours, width, height, clock)
    plot.history?.let { history ->
      val trace = RemoteViews(context.packageName, zoom ?: R.layout.graph_history_trace)
      trace.setImageViewBitmap(R.id.graph_next_plot, history.bitmap)
      if (zoom != null) trace.setDisplayedChild(R.id.graph_flipper, 0)
      // The two children use 100 weight units up to the measured point.
      views.setFloat(R.id.graph_history_row, "setWeightSum", 100f / history.endFraction)
      views.addView(R.id.graph_transition, trace)
    }
    views.setImageViewBitmap(R.id.glucose_graph_sparkline, plot.labels)
    views.setContentDescription(R.id.glucose_graph_sparkline, description)
    views.setOnClickPendingIntent(R.id.glucose_graph_widget_root, WidgetDestination.DAY_GRAPH.pending(context, widgetId))

    val load = SpannableString("IOB ${data.iob} U    COB ${data.cob} g")
    fun tint(label: String, color: Int) {
      val start = load.indexOf(label)
      load.setSpan(ForegroundColorSpan(color), start, start + label.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    tint("IOB", Color.rgb(158, 218, 255))
    tint("COB", Color.rgb(245, 205, 145))
    val inset = px(maxOf(12f, width * .043f))
    val maxLoad = width * .58f
    val length = Paint().apply { textSize = font }.measureText(load.toString())
    val loadFont = font * minOf(1f, maxLoad / length)
    val stacked = length + font * 5.8f > maxLoad
    val top = px((height * .107f - font * (if (stacked) 1.1f else .6f)).coerceAtLeast(1f))
    views.setTextViewText(R.id.glucose_graph_load, load)
    views.setViewPadding(R.id.glucose_graph_load, inset, top, 0, 0)
    size(R.id.glucose_graph_load, loadFont)
    val chrono = R.id.glucose_graph_updated_chrono
    views.setViewVisibility(chrono, if (window == null) View.GONE else View.VISIBLE)
    if (window != null) {
      val age = now - window.current.ts
      val x = if (stacked) inset else inset + px(length + width * .034f)
      val y = if (stacked) top + px(loadFont * 1.23f) else top
      views.setViewPadding(chrono, x, y, 0, 0)
      size(chrono, font * .93f)
      views.setChronometer(chrono, SystemClock.elapsedRealtime() - age, context.getString(R.string.graph_elapsed), true)
    }

    views.setViewPadding(R.id.graph_footer, px(width * .032f), 0, inset, 0)
    val buttons = listOf(R.id.graph_hour_one, R.id.graph_hour_two, R.id.graph_hour_three)
    buttons.forEachIndexed { index, id ->
      val count = index + 1
      val active = count == hours
      val label = context.getString(R.string.graph_hours, count)
      views.setTextViewText(id, label)
      size(id, font * 1.1f)
      views.setContentDescription(id, if (active) context.getString(R.string.graph_hours_selected, count) else label)
      views.setInt(id, "setBackgroundResource", if (active) R.drawable.graph_selected else 0)
      views.setViewPadding(id, 0, 0, 0, 0)
      views.setTextColor(id, if (active) Color.rgb(8, 44, 43) else Color.rgb(204, 218, 230))
      views.setOnClickPendingIntent(id, GlucoseGraphWidgetProvider.selection(context, widgetId, count))
    }

    val pair = window?.loop
    val title = when {
      window != null && !window.fresh -> R.string.summary_old_reading
      pair == null -> R.string.summary_no_loop
      width < 240 -> R.string.graph_loop_compact
      else -> R.string.graph_loop_short
    }
    views.setTextViewText(R.id.graph_loop, context.getString(title))
    views.setTextColor(R.id.graph_loop, if (pair == null) Color.rgb(184, 201, 216) else Color.rgb(200, 188, 255))
    size(R.id.graph_loop, font * .96f)
    views.setContentDescription(R.id.glucose_graph_forecast, if (pair == null) context.getString(title) else
      context.getString(R.string.summary_forecast_description,
        clock.format(Date(pair.first.ts)), pair.first.sgv, clock.format(Date(pair.second.ts)), pair.second.sgv))
    fun prediction(id: Int, point: WidgetForecastPoint?, minutes: Int) {
      views.setViewVisibility(id, if (point == null) View.GONE else View.VISIBLE)
      if (point == null) {
        views.setTextViewText(id, "")
        return
      }
      val target = if (pair != null && pair.alignedWith(window.current.ts))
        context.getString(R.string.graph_offset, minutes) else clock.format(Date(point.ts))
      val text = SpannableString("${point.sgv}\n$target")
      text.setSpan(RelativeSizeSpan(1.42f), 0, text.indexOf('\n'), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      views.setTextViewText(id, text)
      size(id, if (width < 240) font * .88f else font)
      views.setViewPadding(id, px(width * .022f), 0, 0, 0)
    }
    prediction(R.id.graph_first, pair?.first, 5)
    prediction(R.id.graph_second, pair?.second, 10)
    return views
  }

  // ViewFlipper reads its animation from XML. Each scale is target hours / previous hours.
  // The launcher runs the 235 ms zoom locally from a single measured trace, without per-frame IPC.
  private fun zoomLayout(from: Int, target: Int) = when (from to target) {
    1 to 2 -> R.layout.graph_zoom_1_to_2
    1 to 3 -> R.layout.graph_zoom_1_to_3
    2 to 1 -> R.layout.graph_zoom_2_to_1
    2 to 3 -> R.layout.graph_zoom_2_to_3
    3 to 1 -> R.layout.graph_zoom_3_to_1
    3 to 2 -> R.layout.graph_zoom_3_to_2
    else -> null
  }
}
