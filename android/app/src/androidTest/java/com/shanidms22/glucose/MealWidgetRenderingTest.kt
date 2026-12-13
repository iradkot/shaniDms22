package com.shanidms22.glucose

import android.app.PendingIntent
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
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
import java.util.Calendar
import java.util.Locale
import kotlin.math.roundToInt

@RunWith(AndroidJUnit4::class)
class MealWidgetRenderingTest {
  private val now = Calendar.getInstance().apply { set(2026, 4, 5, 20, 30, 0) }.timeInMillis
  private val juice = MealEntry("a", now - 600_000, 10.0, MealKind.JUICE, MealSpeed.FAST, MealState.SYNCED)
  private val meal = MealEntry("b", now - 3_600_000, 40.0, MealKind.MEDIUM, MealSpeed.MEDIUM, MealState.QUEUED)
  private val prior = MealEntry("c", now - 10_800_000, 29.5, MealKind.CUSTOM, MealSpeed.SLOW, MealState.UNCONFIRMED)
  private val graph = MealWidgetView(340, 260, now, MealPage.GRAPH, null, listOf(juice, meal),
    false, false, MealPresets(), connected = true, syncEnabled = true, undo = null, checkAtMs = now + 300_000L)

  @Test fun graphAndJournalUseTheSameRecordsAndReplacePreviousRows() {
    for (language in listOf("en", "he")) for (base in listOf(graph, graph.copy(widthDp = 250, heightDp = 210))) {
      render("graph", language, base) { root, commands ->
        assertTrue(root.findViewById<ImageView>(R.id.meal_plot).drawable != null)
        assertEquals(2, root.findViewById<ViewGroup>(R.id.meal_rows).childCount)
        assertTrue(root.findViewById<TextView>(R.id.meal_check).text.contains("20:35"))
        assertTrue(commands.containsAll(listOf(MealCommand.JUICE, MealCommand.SMALL, MealCommand.MEDIUM,
          MealCommand.LARGE, MealCommand.CUSTOM, MealCommand.SETTINGS, MealCommand.FIRST, MealCommand.SECOND)))
        assertFalse(commands.contains(MealCommand.UNDO))
      }
      val journal = base.copy(page = MealPage.JOURNAL, entries = listOf(juice, meal, prior), hasOlder = true)
      render("journal", language, journal, base) { root, commands ->
        assertEquals(View.GONE, root.findViewById<View>(R.id.meal_plot).visibility)
        val rows = root.findViewById<ViewGroup>(R.id.meal_rows)
        assertEquals(3, rows.childCount)
        val last = rows.getChildAt(2)
        assertTrue(last.findViewById<TextView>(R.id.meal_entry_name).text.contains("29.5"))
        assertEquals(root.context.mealStateLabel(prior.state), last.findViewById<TextView>(R.id.meal_entry_state).text)
        assertTrue(commands.containsAll(listOf(MealCommand.OLDER, MealCommand.THIRD)))
      }
    }
  }

  @Test fun pickerNeedsExplicitSpeedAndDisconnectedWidgetsCannotLog() {
    for (language in listOf("en", "he")) {
      render("speed", language, graph.copy(page = MealPage.SPEED, selected = MealKind.LARGE)) { root, commands ->
        assertTrue(root.findViewById<TextView>(R.id.meal_selected).text.contains("60"))
        assertEquals(setOf(MealCommand.FAST, MealCommand.NORMAL, MealCommand.SLOW, MealCommand.CANCEL, MealCommand.CUSTOM), commands)
      }
      render("disconnected", language, graph.copy(connected = false)) { _, commands ->
        assertEquals(setOf(MealCommand.OPEN_APP), commands)
      }
      render("empty", language, graph.copy(entries = emptyList(), checkAtMs = null, syncEnabled = false), graph) { root, _ ->
        assertEquals(0, root.findViewById<ViewGroup>(R.id.meal_rows).childCount)
        assertEquals(View.VISIBLE, root.findViewById<View>(R.id.meal_empty).visibility)
        assertEquals(root.context.mealStateLabel(MealState.LOCAL), root.findViewById<TextView>(R.id.meal_sync).text)
      }
      render("compact", language, graph.copy(widthDp = 200, heightDp = 126, undo = meal)) { root, commands ->
        assertTrue(root.findViewById<View>(R.id.meal_juice).hasOnClickListeners())
        assertTrue(commands.contains(MealCommand.UNDO))
      }
    }
  }

  @Test fun presetsKeepDecimalsWhenResized() {
    for (language in listOf("he", "en")) {
      val presets = MealPresets(juice = 12.5, small = 100.9, medium = 200.9, large = 300.9)
      val recent = meal.copy(grams = presets.medium, state = MealState.REJECTED)
      val data = graph.copy(widthDp = 250, heightDp = 210, entries = listOf(recent),
        presets = presets, checkAtMs = null, undo = recent, syncEnabled = false)
      render("presets", language, data) { root, commands ->
        assertTrue(root.findViewById<TextView>(R.id.meal_juice).text.contains("12.5"))
        assertTrue(root.findViewById<TextView>(R.id.meal_large).text.contains("300.9"))
        assertTrue(commands.contains(MealCommand.UNDO))
      }
      render("speed", language, data.copy(page = MealPage.SPEED, selected = MealKind.MEDIUM)) { root, _ ->
        assertTrue(root.findViewById<TextView>(R.id.meal_selected).text.contains("200.9"))
      }
    }
  }

  @Test fun previousDaysRemainAvailableWithoutExtendingThePlot() {
    val old = meal.copy(timeMs = now - 2 * 86_400_000L)
    val latest = graph.copy(entries = listOf(juice, old), undo = juice)
    render("juice", "he", latest) { root, _ ->
      val plot = root.findViewById<ImageView>(R.id.meal_plot)
      assertTrue(plot.contentDescription.contains(root.context.mealKindLabel(juice.kind)))
      assertFalse(plot.contentDescription.contains(root.context.mealKindLabel(old.kind)))
      val rows = root.findViewById<ViewGroup>(R.id.meal_rows)
      assertEquals(2, rows.childCount)
      assertTrue(rows.getChildAt(1).findViewById<TextView>(R.id.meal_entry_time).text.contains("/"))
    }
    render("past", "he", latest.copy(entries = listOf(old), undo = null, checkAtMs = null), latest) { root, _ ->
      val plot = root.findViewById<ImageView>(R.id.meal_plot)
      assertEquals(View.GONE, plot.visibility)
      assertTrue((plot.drawable as? BitmapDrawable)?.bitmap == null)
      assertTrue(plot.contentDescription.isNullOrEmpty())
    }
  }

  private fun render(
    name: String,
    language: String,
    data: MealWidgetView,
    previous: MealWidgetView? = null,
    verify: (View, Set<MealCommand>) -> Unit,
  ) {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    var error: Throwable? = null
    instrumentation.runOnMainSync {
      try {
        val configuration = Configuration(instrumentation.targetContext.resources.configuration).apply {
          setLocale(Locale.forLanguageTag(language))
          fontScale = if (data.widthDp < 300) 1.3f else 1f
        }
        val context = instrumentation.targetContext.createConfigurationContext(configuration)
        val host = FrameLayout(context).apply { layoutDirection = configuration.layoutDirection }
        val commands = mutableSetOf<MealCommand>()
        fun views(state: MealWidgetView) = MealWidgetRenderer.render(context, state) { command ->
          commands.add(command)
          PendingIntent.getBroadcast(context, command.ordinal,
            Intent("widget.qa.$command").setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE)
        }
        val root = views(previous ?: data).apply(context, host)
        host.addView(root)
        if (previous != null) {
          commands.clear()
          views(data).reapply(context, root)
        }
        val width = (data.widthDp * context.resources.displayMetrics.density).roundToInt()
        val height = (data.heightDp * context.resources.displayMetrics.density).roundToInt()
        host.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
          View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY))
        host.layout(0, 0, width, height)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        host.draw(Canvas(bitmap))
        val output = File(context.getExternalFilesDir(null), "widget-meal-qa").apply { mkdirs() }
        File(output, "$name-$language-${data.widthDp}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()
        verify(root, commands)
        assertReadable(root)
      } catch (e: Throwable) { error = e }
    }
    error?.let { throw it }
  }

  private fun assertReadable(v: View) {
    if (v.visibility != View.VISIBLE) return
    if (v is ViewGroup) repeat(v.childCount) { assertReadable(v.getChildAt(it)) }
    if (v !is TextView || v.text.isBlank()) return
    val layout = v.layout
    assertTrue("No visible text: ${v.text}", layout != null && layout.lineCount > 0)
    assertTrue("Cut off: ${v.text} at ${v.width}x${v.height}", layout.getLineBottom(layout.lineCount - 1) <= v.height)
    assertTrue("Missing lines: ${v.text}", layout.getLineEnd(layout.lineCount - 1) == v.text.length)
    repeat(layout.lineCount) { line ->
      assertTrue("Too wide: ${v.text}", layout.getLineWidth(line) <= v.width - v.compoundPaddingLeft - v.compoundPaddingRight + 1)
    }
  }
}
