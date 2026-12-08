package com.shanidms22.glucose

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Handles Stop and Snooze on glucose alert notifications, also when the app is closed. */
class GlucoseAlertActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    val app = context.applicationContext ?: context
    val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1)
    when (action) {
      ACTION_STOP -> {
        GlucoseAlarmPlayer.stop(app)
        if (notificationId >= 0) GlucoseAlertNotifier.cancel(app, notificationId)
      }
      ACTION_SNOOZE -> {
        GlucoseAlarmPlayer.stop(app)
        val ruleId = intent.getStringExtra(EXTRA_RULE_ID)
        val minutes = intent.getIntExtra(EXTRA_MINUTES, 0)
        if (!ruleId.isNullOrBlank() && minutes in 1..24 * 60) {
          GlucoseAlertStore.snooze(app, ruleId, System.currentTimeMillis() + minutes * 60_000L)
        }
        if (notificationId >= 0) GlucoseAlertNotifier.cancel(app, notificationId)
      }
    }
  }

  companion object {
    const val ACTION_STOP = "com.shanidms22.glucose.ALERT_STOP"
    const val ACTION_SNOOZE = "com.shanidms22.glucose.ALERT_SNOOZE"
    const val EXTRA_RULE_ID = "ruleId"
    const val EXTRA_NOTIFICATION_ID = "notificationId"
    const val EXTRA_MINUTES = "minutes"
  }
}
