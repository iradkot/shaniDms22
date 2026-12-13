package com.shanidms22.glucose

import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.shanidms22.MainActivity
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WidgetDestinationTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext

  @After fun clear() { WidgetDestination.consume() }

  @Test fun widgetAndDestinationIdentifyExplicitImmutableClicks() {
    val buttons = listOf(914801, 914802).flatMap { id -> WidgetDestination.entries.map { it.pending(context, id) } }
    try {
      assertEquals(8, buttons.distinct().size)
      if (Build.VERSION.SDK_INT >= 31) assertTrue(buttons.all { it.isImmutable })
    } finally {
      buttons.forEach { it.cancel() }
    }
  }

  @Test fun coldLaunchIsConsumedOnceAndWarmClicksReplaceUnclaimedLaunches() {
    val routes = mapOf(
      WidgetDestination.DAY_GRAPH to "day-graph",
      WidgetDestination.DAILY_OVERVIEW to "daily-overview",
      WidgetDestination.MEALS to "meals",
      WidgetDestination.SETTINGS to "settings",
    )
    for ((destination, expected) in routes) {
      val click = destination.launchIntent(context)
      assertEquals(ComponentName(context, MainActivity::class.java), click.component)
      assertNull(click.data)
      assertNull(click.extras)
      assertTrue(WidgetDestination.capture(click))
      assertEquals(Intent.ACTION_MAIN, click.action)
      assertEquals(expected, WidgetDestination.consume())
      assertNull(WidgetDestination.consume())
      assertFalse(WidgetDestination.capture(click))
    }
    WidgetDestination.capture(WidgetDestination.DAY_GRAPH.launchIntent(context))
    WidgetDestination.capture(WidgetDestination.MEALS.launchIntent(context))
    assertEquals("meals", WidgetDestination.consume())
    assertNull(WidgetDestination.consume())
  }

  @Test fun restoreHistoryAndUnrelatedLaunchesCannotReplayAWidget() {
    fun click() = WidgetDestination.DAILY_OVERVIEW.launchIntent(context)
    assertFalse(WidgetDestination.capture(click(), restored = true))
    assertNull(WidgetDestination.consume())
    for (ignored in listOf(
      click().addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY),
      click().setData(Uri.parse("https://example.invalid")),
      click().setAction("com.shanidms22.glucose.OPEN_WIDGET.unknown"),
      Intent(Intent.ACTION_MAIN), Intent(GlucoseAlertNotifier.ACTION_OPEN_FROM_ALERT),
    )) {
      assertTrue(WidgetDestination.capture(click()))
      assertFalse(WidgetDestination.capture(ignored))
      assertNull(WidgetDestination.consume())
    }
  }
}
