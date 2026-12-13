package com.shanidms22.glucose

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri

class GlucoseGraphWidgetProvider : BaseGlucoseWidgetProvider() {
  companion object {
    private const val SELECT_RANGE = "com.shanidms22.glucose.SELECT_GRAPH_RANGE"
    private fun prefs(context: Context) =
      context.getSharedPreferences("glucose_graph_widget_ui_v1", Context.MODE_PRIVATE)

    internal fun hours(context: Context, widgetId: Int): Int {
      val selected = prefs(context).getInt(widgetId.toString(), 0)
      if (selected in 1..3) return selected
      return context.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE)
        .getInt(GlucoseSyncWorker.KEY_SPARKLINE_HOURS, 3).coerceIn(1, 3)
    }

    internal fun selection(context: Context, widgetId: Int, hours: Int): PendingIntent {
      require(hours in 1..3)
      // Extras alone do not distinguish PendingIntents for the three launcher buttons.
      val intent = Intent(context, GlucoseGraphWidgetProvider::class.java)
        .setAction(SELECT_RANGE)
        .setData(Uri.parse("shanidms22://graph-widget/$widgetId/$hours"))
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
      return PendingIntent.getBroadcast(
        context, widgetId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != SELECT_RANGE) return super.onReceive(context, intent)
    val hours = intent.data?.lastPathSegment?.toIntOrNull() ?: return
    if (hours !in 1..3) return
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val provider = ComponentName(context, GlucoseGraphWidgetProvider::class.java)
    if (id !in AppWidgetManager.getInstance(context).getAppWidgetIds(provider)) return
    val previous = hours(context, id)
    prefs(context).edit().putInt(id.toString(), hours).apply()
    GlucoseWidgetUpdater.refreshGraph(context, id, previous)
    GlucoseWidgetSync.fillGraphHistoryIfNeeded(context, hours)
  }

  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    val edit = prefs(context).edit()
    appWidgetIds.forEach { edit.remove(it.toString()) }
    edit.apply()
    super.onDeleted(context, appWidgetIds)
  }

  override fun onRestored(context: Context, oldWidgetIds: IntArray, newWidgetIds: IntArray) {
    val preferences = prefs(context)
    val edit = preferences.edit()
    // Transfer explicit choices only. Unset instances should keep following the app default.
    oldWidgetIds.forEach { edit.remove(it.toString()) }
    oldWidgetIds.zip(newWidgetIds).forEach { (old, new) ->
      val selected = preferences.getInt(old.toString(), 0)
      if (selected in 1..3) edit.putInt(new.toString(), selected) else edit.remove(new.toString())
    }
    edit.apply()
    super.onRestored(context, oldWidgetIds, newWidgetIds)
  }
}
