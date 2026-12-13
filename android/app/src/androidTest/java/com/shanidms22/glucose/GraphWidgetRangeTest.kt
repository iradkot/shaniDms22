package com.shanidms22.glucose

import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GraphWidgetRangeTest {
  private val base = InstrumentationRegistry.getInstrumentation().targetContext

  @Test fun launcherButtonsAreDistinctAcrossRangesAndInstances() {
    val buttons = listOf(917301, 917302).flatMap { id ->
      (1..3).map { GlucoseGraphWidgetProvider.selection(base, id, it) }
    }
    try {
      assertEquals(6, buttons.distinct().size)
      if (Build.VERSION.SDK_INT >= 31) assertTrue(buttons.all { it.isImmutable })
    } finally {
      buttons.forEach { it.cancel() }
    }
  }

  @Test fun restoreRemapsOnlyExplicitChoicesAndDeletionResetsToDefault() {
    val scope = "graph_test_${UUID.randomUUID()}_"
    val context = object : ContextWrapper(base) {
      override fun getSharedPreferences(name: String, mode: Int) = baseContext.getSharedPreferences(scope + name, mode)
    }
    val graphPrefs = "glucose_graph_widget_ui_v1"
    val defaults = context.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE)
    val choices = context.getSharedPreferences(graphPrefs, Context.MODE_PRIVATE)
    val provider = GlucoseGraphWidgetProvider()
    fun hours(id: Int) = GlucoseGraphWidgetProvider.hours(context, id)
    try {
      assertEquals(3, hours(1))
      defaults.edit().putInt(GlucoseSyncWorker.KEY_SPARKLINE_HOURS, 1).apply()
      choices.edit().putInt("1", 2).putInt("2", 3).apply()
      provider.onRestored(context, intArrayOf(1, 2, 3), intArrayOf(2, 4, 5))
      assertEquals(listOf(1, 2, 3, 1), listOf(1, 2, 4, 5).map(::hours))
      defaults.edit().putInt(GlucoseSyncWorker.KEY_SPARKLINE_HOURS, 3).apply()
      assertEquals(3, hours(5))
      assertEquals(2, hours(2))
      provider.onDeleted(context, intArrayOf(2))
      assertEquals(3, hours(2))
    } finally {
      listOf(GlucoseSyncWorker.PREFS, graphPrefs).forEach { name ->
        context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        base.deleteSharedPreferences(scope + name)
      }
    }
  }
}
