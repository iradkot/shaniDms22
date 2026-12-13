package com.shanidms22.glucose

import android.animation.ValueAnimator
import android.appwidget.AppWidgetManager
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.animation.Transformation
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import android.widget.ViewFlipper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.shanidms22.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.roundToInt

@RunWith(AndroidJUnit4::class)
class GraphWidgetRenderingTest {
  @Test fun resizingWithoutNewOptionsKeepsTheTraceAlignedWithThePlot() {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val context = instrumentation.targetContext
    val ts = System.currentTimeMillis() - 60_000L
    val data = WidgetGraphData(149, "→", ts, "0.8", "0", 70, 140,
      listOf(WidgetEntryPoint(ts - 300_000, 145, null)), WidgetSummaryForecast(
        WidgetForecastPoint(ts + 300_000, 150), WidgetForecastPoint(ts + 600_000, 152)))
    val options = Bundle().apply {
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 330)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 154)
    }
    instrumentation.runOnMainSync {
      fun spec(px: Int) = View.MeasureSpec.makeMeasureSpec(px, View.MeasureSpec.EXACTLY)
      val host = FrameLayout(context)
      val views = GlucoseGraphWidgetRenderer.build(context, 917305, options, data, 1)
      val root = views.apply(context, host)
      host.addView(root)
      val trace = root.findViewById<ImageView>(R.id.graph_next_plot)
      val plot = root.findViewById<ImageView>(R.id.glucose_graph_sparkline)
      // A launcher may rotate or resize the same RemoteViews before the next update.
      for ((width, height) in listOf(660 to 308, 920 to 240, 540 to 394)) {
        host.measure(spec(width), spec(height))
        host.layout(0, 0, width, height)
        val bounds = Rect(0, 0, trace.width, trace.height)
        host.offsetDescendantRectToMyCoords(trace, bounds)
        val currentX = plot.width * (.08f + (.956f - .08f) * 60 / 70)
        assertEquals(currentX, bounds.right.toFloat(), 2f)
        assertEquals(plot.height * .33f, bounds.top.toFloat(), 2f)
        assertEquals(plot.height * .84f, bounds.bottom.toFloat(), 2f)
      }
    }
  }

  @Test fun onlyRangeChangesAnimateAndRefreshClearsTheTransition() {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val context = instrumentation.targetContext
    val ts = System.currentTimeMillis() - 60_000L
    val history = (0..36).map { WidgetEntryPoint(ts - it * 300_000L, 149 - it, null) }
    val data = WidgetGraphData(149, "→", ts, "0.8", "0", 70, 140, history, null)
    val motionEnabled = Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled()
    instrumentation.runOnMainSync {
      fun render(hours: Int, previous: Int? = null) =
        GlucoseGraphWidgetRenderer.build(context, 917304, null, data, hours, previous)
      val root = render(1).apply(context, FrameLayout(context))
      for (from in 1..3) for (to in 1..3) {
        render(to, from).reapply(context, root)
        assertTrue(root.findViewById<ImageView>(R.id.graph_next_plot).drawable != null)
        val flipper = root.findViewById<ViewFlipper>(R.id.graph_flipper)
        if (from == to || !motionEnabled) assertNull(flipper)
        else {
          assertEquals(1, flipper.childCount)
          val zoom = flipper.inAnimation
          assertEquals(235L, zoom.duration)
          zoom.initialize(240, 100, 240, 100)
          zoom.startTime = 0L
          // Omitting the scale on the unchanged axis can collapse the whole measured trace.
          for (at in listOf(0L, 117L, 235L)) {
            val frame = Transformation()
            zoom.getTransformation(at, frame)
            val points = floatArrayOf(0f, 0f, 240f, 100f)
            frame.matrix.mapPoints(points)
            assertEquals(100f, points[3] - points[1], .01f)
            assertEquals(240f, points[2], .01f)
            if (at == 0L) assertEquals(240f * to / from, points[2] - points[0], .01f)
            if (at == 235L) assertEquals(0f, points[0], .01f)
          }
        }
        render(to).reapply(context, root)
        assertNull(root.findViewById<ViewFlipper>(R.id.graph_flipper))
        assertEquals(1, root.findViewById<FrameLayout>(R.id.graph_transition).childCount)
      }
    }
  }

  @Test fun launcherRebindsRangeAndClearsOldReadingsAndForecasts() {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val context = instrumentation.targetContext
    val timestamp = System.currentTimeMillis() - 79_000L
    val data = WidgetGraphData(149, "→", timestamp, "0.8", "0", 70, 140,
      listOf(WidgetEntryPoint(timestamp - 300_000, 145, null)), WidgetSummaryForecast(
        WidgetForecastPoint(timestamp + 300_000, 150), WidgetForecastPoint(timestamp + 600_000, 152)))
    val options = Bundle().apply {
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 180)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110)
    }
    fun render(state: WidgetGraphData, hours: Int) =
      GlucoseGraphWidgetRenderer.build(context, 917303, options, state, hours)

    instrumentation.runOnMainSync {
      val root = render(data, 1).apply(context, FrameLayout(context))
      fun text(id: Int) = root.findViewById<TextView>(id)
      val graph = root.findViewById<ImageView>(R.id.glucose_graph_sparkline)
      assertTrue(graph.drawable != null && graph.contentDescription.contains("149"))
      assertTrue(root.hasOnClickListeners())
      assertTrue(text(R.id.glucose_graph_load).text.contains("IOB 0.8 U"))
      assertTrue(text(R.id.graph_first).text.startsWith("150"))
      assertTrue(text(R.id.graph_second).text.startsWith("152"))
      val density = context.resources.displayMetrics.density
      fun spec(dp: Int) = View.MeasureSpec.makeMeasureSpec((dp * density).roundToInt(), View.MeasureSpec.EXACTLY)
      val buttons = listOf(R.id.graph_hour_one, R.id.graph_hour_two, R.id.graph_hour_three)
      buttons.forEachIndexed { index, id ->
        val hours = index + 1
        render(data, hours).reapply(context, root)
        root.measure(spec(180), spec(110))
        root.layout(0, 0, root.measuredWidth, root.measuredHeight)
        val button = text(id)
        assertTrue(button.hasOnClickListeners())
        assertEquals(context.getString(R.string.graph_hours_selected, hours), button.contentDescription)
        assertTrue(button.layout.height <= button.height - button.compoundPaddingTop - button.compoundPaddingBottom)
      }
      render(data.copy(forecast = null), 3).reapply(context, root)
      for (id in listOf(R.id.graph_first, R.id.graph_second)) {
        assertEquals(View.GONE, text(id).visibility)
        assertTrue(text(id).text.isEmpty())
      }
      render(data.copy(value = null, timestamp = null), 3).reapply(context, root)
      assertNull(root.findViewById<ImageView>(R.id.graph_next_plot))
      assertEquals(context.getString(R.string.summary_waiting), graph.contentDescription)
      assertEquals(View.GONE, text(R.id.glucose_graph_updated_chrono).visibility)
    }
  }
}
