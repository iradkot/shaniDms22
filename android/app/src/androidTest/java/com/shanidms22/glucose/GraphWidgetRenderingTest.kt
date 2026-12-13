package com.shanidms22.glucose

import android.appwidget.AppWidgetManager
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.shanidms22.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.roundToInt

@RunWith(AndroidJUnit4::class)
class GraphWidgetRenderingTest {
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
      assertEquals(context.getString(R.string.summary_waiting), graph.contentDescription)
      assertEquals(View.GONE, text(R.id.glucose_graph_updated_chrono).visibility)
    }
  }
}
