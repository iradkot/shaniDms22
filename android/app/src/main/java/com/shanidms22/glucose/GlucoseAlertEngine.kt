package com.shanidms22.glucose

import android.content.Context
import java.util.Calendar
import java.util.UUID

/**
 * Background glucose alerts. Every native glucose refresh (foreground service loop, exact
 * alarm, WorkManager, or a reading pushed by the open app) passes its newest reading here.
 */
internal object GlucoseAlertEngine {
  @Synchronized
  fun onGlucoseSample(
    context: Context,
    activeSourceIdentity: String?,
    sample: NativeAlertSample,
    nowMs: Long = System.currentTimeMillis(),
  ) {
    val app = context.applicationContext ?: context
    val configuration = GlucoseAlertStore.readConfiguration(app) ?: return
    if (configuration.rules.isEmpty()) return
    val plan = GlucoseAlertStore.withStateLock {
      planNativeAlerts(
        configuration = configuration,
        activeSourceIdentity = activeSourceIdentity,
        state = GlucoseAlertStore.readState(app),
        sample = sample,
        nowMs = nowMs,
        localMinuteOfDay = localMinuteOfDay(nowMs),
      )?.also {
        // Persist first, so a crash while notifying cannot make the same reading alert twice.
        GlucoseAlertStore.writeState(app, it.nextState)
      }
    } ?: return
    if (plan.triggered.isEmpty()) return
    GlucoseAlertStore.appendOccurrences(
      app,
      plan.triggered.map { rule ->
        NativeAlertOccurrence(
          id = "native-alert.${UUID.randomUUID()}",
          workspaceScopeId = configuration.workspaceScopeId,
          occurredAtMs = nowMs,
          rule = rule,
          valueMgDl = sample.sgv,
          observationTrend = plan.observationTrend,
        )
      },
    )
    GlucoseAlertNotifier.deliver(app, configuration, plan.triggered, sample)
  }

  private fun localMinuteOfDay(timestampMs: Long): Int {
    val calendar = Calendar.getInstance().apply { timeInMillis = timestampMs }
    return calendar.get(Calendar.HOUR_OF_DAY) * 60 + calendar.get(Calendar.MINUTE)
  }
}
