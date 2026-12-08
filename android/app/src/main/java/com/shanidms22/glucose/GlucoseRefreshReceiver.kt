package com.shanidms22.glucose

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class GlucoseRefreshReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != GlucoseSyncScheduler.REFRESH_ALARM_ACTION) return

    val appContext = context.applicationContext
    // Schedule the next wake-up first so a failure below cannot end the chain.
    GlucoseSyncScheduler.scheduleRefreshAlarm(appContext)
    runCatching { GlucoseSyncScheduler.ensureMonitoringService(appContext) }
    GlucoseWidgetUpdater.updateWidgets(context)

    val pendingResult = goAsync()
    // The broadcast's own wake lock ends with finish(); keep the CPU awake for the whole refresh.
    val wakeLock = runCatching {
      (appContext.getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "shanidms22:glucose-refresh")
        .apply {
          setReferenceCounted(false)
          acquire(WAKE_LOCK_TIMEOUT_MS)
        }
    }.getOrNull()
    var finished = false
    fun finishBroadcast() {
      synchronized(this) {
        if (finished) return
        finished = true
      }
      runCatching { pendingResult.finish() }
    }
    CoroutineScope(Dispatchers.IO).launch {
      try {
        // Glucose and alerts first; release the broadcast before slower history downloads.
        val synced = runCatching {
          GlucoseWidgetSync.syncOnce(appContext, onGlucoseProcessed = ::finishBroadcast)
        }.getOrDefault(false)
        if (!synced &&
          GlucoseWidgetCredentialStore.readSyncConfiguration(appContext) is WidgetSyncConfiguration.Ready
        ) {
          // Often the network is not back yet after deep sleep. WorkManager retries once it is.
          runCatching { GlucoseSyncScheduler.enqueueImmediate(appContext) }
        }
      } finally {
        finishBroadcast()
        wakeLock?.let { lock -> runCatching { if (lock.isHeld) lock.release() } }
      }
    }
  }

  private companion object {
    const val WAKE_LOCK_TIMEOUT_MS = 90_000L
  }
}
