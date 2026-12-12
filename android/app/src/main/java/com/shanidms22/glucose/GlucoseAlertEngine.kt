package com.shanidms22.glucose

import android.content.Context
import java.util.Calendar
import java.util.UUID
import org.json.JSONObject

/**
 * Background glucose alerts. Every native glucose refresh (foreground service loop, exact
 * alarm, WorkManager, or a reading pushed by the open app) passes its newest reading here.
 */
internal object GlucoseAlertEngine {
  @Synchronized
  fun onGlucoseSample(
    context: Context,
    activeSourceIdentity: String?,
    sample: NativeAlertSample?,
    nowMs: Long = System.currentTimeMillis(),
    forecast: WidgetForecastSeries? = null,
    workspaceScopeId: String? = null,
  ) {
    val app = context.applicationContext ?: context
    val (configuration, plan) = GlucoseAlertStore.withStateLock {
      val configuration = GlucoseAlertStore.readConfiguration(app) ?: return@withStateLock null
      if (!configuration.hasEnabledRules ||
        (workspaceScopeId != null && workspaceScopeId != configuration.workspaceScopeId)
      ) return@withStateLock null
      planNativeAlerts(
        configuration = configuration,
        activeSourceIdentity = activeSourceIdentity,
        state = GlucoseAlertStore.readState(app),
        sample = sample,
        nowMs = nowMs,
        localMinuteOfDay = localMinuteOfDay(nowMs),
        forecast = forecast,
      )?.let {
        // Persist first, so a crash while notifying cannot make the same reading alert twice.
        GlucoseAlertStore.writeState(app, it.nextState)
        configuration to it
      }
    } ?: return
    if (plan.triggered.isEmpty() && plan.forecastTriggers.isEmpty()) return
    val forecasts = plan.forecastTriggers.map {
      GlucoseAlertNotifier.forecastNotification(configuration.locale, it, nowMs)
    }
    val entries = plan.triggered.map { rule ->
      nativeAlertOccurrenceToJson(NativeAlertOccurrence(
        id = "native-alert.${UUID.randomUUID()}",
        workspaceScopeId = configuration.workspaceScopeId,
        occurredAtMs = nowMs,
        rule = rule,
        valueMgDl = requireNotNull(sample).sgv,
        observationTrend = plan.observationTrend,
      ))
    }.toMutableList()
    forecasts.forEach { forecast ->
      entries.add(JSONObject()
        .put("id", "native-alert.${UUID.randomUUID()}")
        .put("workspaceScopeId", configuration.workspaceScopeId)
        .put("occurredAtMs", nowMs)
        .put("ruleId", forecast.ruleId)
        .put("forecast", JSONObject().put("title", forecast.text.title).put("body", forecast.text.body)))
    }
    GlucoseAlertStore.appendOccurrences(app, entries)
    GlucoseAlertNotifier.deliver(app, configuration, plan.triggered, sample, forecasts)
  }

  private fun localMinuteOfDay(timestampMs: Long): Int {
    val calendar = Calendar.getInstance().apply { timeInMillis = timestampMs }
    return calendar.get(Calendar.HOUR_OF_DAY) * 60 + calendar.get(Calendar.MINUTE)
  }
}
