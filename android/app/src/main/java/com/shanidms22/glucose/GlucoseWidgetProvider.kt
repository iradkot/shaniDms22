package com.shanidms22.glucose

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.ComponentName
import android.content.Intent

class GlucoseWidgetProvider : BaseGlucoseWidgetProvider() {
  companion object {
    const val ACTION_SHOW_PAGE = "com.shanidms22.glucose.SHOW_SUMMARY_PAGE"
    const val ACTION_CYCLE_COMPARISON = "com.shanidms22.glucose.CYCLE_SUMMARY_COMPARISON"
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ACTION_CYCLE_COMPARISON || intent.action == ACTION_SHOW_PAGE) {
      val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
      val activeIds = AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, GlucoseWidgetProvider::class.java))
      if (id in activeIds) {
        if (intent.action == ACTION_SHOW_PAGE) {
          val page = SummaryPage.entries.firstOrNull { it.name == intent.data?.lastPathSegment } ?: return
          GlucoseSummaryWidgetPreferences.show(context, id, page)
        } else {
          GlucoseSummaryWidgetPreferences.toggle(context, id)
        }
        GlucoseWidgetUpdater.updateWidgets(context)
      }
      return
    }
    super.onReceive(context, intent)
  }

  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    GlucoseSummaryWidgetPreferences.remove(context, appWidgetIds)
    super.onDeleted(context, appWidgetIds)
  }

  override fun onRestored(context: Context, oldWidgetIds: IntArray, newWidgetIds: IntArray) {
    GlucoseSummaryWidgetPreferences.restore(context, oldWidgetIds, newWidgetIds)
    super.onRestored(context, oldWidgetIds, newWidgetIds)
    GlucoseWidgetUpdater.updateWidgets(context)
  }
}
