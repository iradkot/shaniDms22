package com.shanidms22.glucose

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Bundle

/** All widget surfaces share the same sync job. Cancel it only after the last surface is gone. */
abstract class BaseGlucoseWidgetProvider : AppWidgetProvider() {
  private fun refresh(context: Context) {
    GlucoseSyncScheduler.scheduleFromPrefs(context)
    GlucoseSyncScheduler.requestImmediateRefresh(context)
    GlucoseWidgetUpdater.updateWidgets(context)
  }

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    super.onUpdate(context, appWidgetManager, appWidgetIds)
    refresh(context)
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle,
  ) {
    super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
    GlucoseWidgetUpdater.updateWidgets(context)
  }

  override fun onEnabled(context: Context) {
    super.onEnabled(context)
    refresh(context)
  }

  override fun onDisabled(context: Context) {
    super.onDisabled(context)
    if (!GlucoseWidgetUpdater.hasActiveWidgets(context)) {
      GlucoseSyncScheduler.cancel(context)
    }
  }
}
