package com.shanidms22.glucose

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.shanidms22.MainActivity
import java.util.concurrent.atomic.AtomicReference

/** Widget clicks can only navigate, never carry account data or execute a meal/alert action. */
internal enum class WidgetDestination(val route: String) {
  DAY_GRAPH("day-graph"),
  DAILY_OVERVIEW("daily-overview"),
  MEALS("meals"),
  SETTINGS("settings");

  // Action participates in PendingIntent identity, unlike extras. The request code separates widgets.
  private val action = "com.shanidms22.glucose.OPEN_WIDGET.$route"

  internal fun launchIntent(context: Context): Intent = Intent(context, MainActivity::class.java)
    .setAction(action)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

  fun pending(context: Context, widgetId: Int): PendingIntent = PendingIntent.getActivity(
    context, widgetId, launchIntent(context), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  companion object {
    // The activity can start before React exists. Keep only the latest launch until JS claims it.
    private val next = AtomicReference<WidgetDestination?>()

    fun capture(intent: Intent?, restored: Boolean = false): Boolean {
      val destination = entries.firstOrNull { it.action == intent?.action }
      if (destination != null) intent?.action = Intent.ACTION_MAIN
      val fresh = !restored && (intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
      val accepted = destination?.takeIf { fresh && intent?.data == null }
      next.set(accepted)
      return accepted != null
    }

    fun consume(): String? = next.getAndSet(null)?.route
  }
}
