package com.shanidms22.glucose

import android.content.Context
import com.shanidms22.BuildConfig
import android.os.SystemClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.CoroutineStart
import org.json.JSONArray

internal object GlucoseWidgetSync {
  private val foregroundRefresh = WidgetDailyRefreshThrottle()
  private val historyRefresh = WidgetDailyRefreshThrottle()
  private val asyncJobs = mutableSetOf<Job>()

  /** A launcher summary must also recover while foreground glucose is updating. */
  fun refreshDailyIfNeeded(context: Context, requestRefresh: (Context) -> Unit = ::syncAsync) {
    val configuration = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as? WidgetSyncConfiguration.Ready ?: return
    val summary = WidgetDailySummaryStore.read(context)
    if (summary?.range != null && System.currentTimeMillis() - summary.updatedAtMs < 5 * 60_000L) return
    val thresholds = GlucoseWidgetUpdater.getRangeThresholds(context)
    if (foregroundRefresh.claim(configuration, thresholds, SystemClock.elapsedRealtime())) requestRefresh(context)
  }

  /**
   * [onGlucoseProcessed] runs once the newest reading has been stored and checked against the
   * alert rules, before the optional (and possibly slow) daily history refresh.
   */
  fun syncOnce(
    context: Context,
    onGlucoseProcessed: () -> Unit = {},
    fetch: (String, String?) -> JSONArray? = ::fetchWidgetJsonArray,
  ): Boolean {
    var glucoseProcessedReported = false
    fun reportGlucoseProcessed() {
      if (glucoseProcessedReported) return
      glucoseProcessedReported = true
      runCatching(onGlucoseProcessed)
    }
    try {
      return syncOnceInternal(context, fetch, ::reportGlucoseProcessed)
    } finally {
      reportGlucoseProcessed()
    }
  }

  private fun syncOnceInternal(
    context: Context,
    fetch: (String, String?) -> JSONArray?,
    onGlucoseProcessed: () -> Unit,
  ): Boolean {
    val configuration = when (val stored = GlucoseWidgetCredentialStore.readSyncConfiguration(context)) {
      is WidgetSyncConfiguration.Ready -> stored
      WidgetSyncConfiguration.Disabled -> return false
      WidgetSyncConfiguration.CredentialUnavailable -> {
        // The vault already disabled the preference. Stop alarms, work, and live mode too.
        // Recheck under the configuration lock so a concurrent reconfiguration is not canceled.
        GlucoseSyncScheduler.cancelIfConfigurationUnavailable(context)
        return false
      }
    }
    val prefs = context.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE)
    val guardedFetch: (String, String?) -> JSONArray? = { url, credential ->
      if (GlucoseWidgetCredentialStore.readSyncConfiguration(context) != configuration) null else fetch(url, credential)
    }
    val baseUrl = configuration.baseUrl
    val secret = configuration.apiSecretSha1
    val sparklineHours = prefs.getInt(GlucoseSyncWorker.KEY_SPARKLINE_HOURS, 3).coerceIn(1, 12)
    // Publish an initial slice immediately. The complete range query below fills dense CGM histories.
    val entries = fetchRecentEntries(baseUrl, secret, maxOf(3, sparklineHours), guardedFetch)
    val latest = latestWidgetBgFromEntries(entries)
    if (latest == null && GlucoseAlertStore.readConfiguration(context)?.hasEnabledForecastRules != true) return false
    val load = runCatching {
      guardedFetch("${baseUrl.trimEnd('/')}/api/v1/devicestatus.json?count=12", secret)?.let {
        parseWidgetLoad(it, System.currentTimeMillis())
      }
    }.getOrNull()
    if (latest == null) {
      if (GlucoseWidgetCredentialStore.readSyncConfiguration(context) == configuration) {
        runCatching {
          GlucoseAlertEngine.onGlucoseSample(context, configuration.sourceIdentity, sample = null, forecast = load?.loopForecast)
        }
      }
      return false
    }
    val (low, high) = GlucoseWidgetUpdater.getRangeThresholds(context)

    val glucoseSaved = GlucoseWidgetCredentialStore.withConfigurationLock {
      // Network requests may finish after an account switch or credential rotation.
      if (GlucoseWidgetCredentialStore.readSyncConfiguration(context) != configuration) return@withConfigurationLock false
      val history = parseValidWidgetEntries(entries)
      val nowMs = System.currentTimeMillis()
      GlucoseWidgetUpdater.save(
        context,
        latest.sgv,
        latest.trend,
        latest.date,
        load?.iob,
        load?.cob,
        null,
        null,
        null,
        null,
        calculateWidgetTir(entries, sparklineHours, low, high),
        null,
        null,
        null,
        null,
        null,
        widgetEntriesToSparkline(entries, sparklineHours),
        preserveInsulinStats = true,
        historyPoints = history,
        iobTimestampMs = load?.iobTimestampMs,
        cobTimestampMs = load?.cobTimestampMs,
        summarySource = configuration,
        publishedLoop = load?.loopForecast,
      )
      if (BuildConfig.SHANI_EXPERIMENTAL_FEATURES_ENABLED) {
        val snapshot = WidgetForecastSnapshot(nowMs, latest.date, history, listOfNotNull(load?.loopForecast, nightscoutWidgetForecast(history, nowMs)))
        GlucoseWidgetUpdater.saveForecast(context, baseUrl, widgetForecastSnapshotJson(snapshot), native = true)
      }
      GlucoseWidgetUpdater.updateWidgets(context)
      GlucoseWidgetUpdater.updateNotification(context)
      true
    }
    // Fresh glucose must reach the launcher before optional, potentially paginated history work.
    if (!glucoseSaved) return false
    newestWidgetEntry(entries)?.let { newest ->
      runCatching {
        GlucoseAlertEngine.onGlucoseSample(
          context,
          configuration.sourceIdentity,
          NativeAlertSample(newest.sgv, newest.ts, newest.direction),
          forecast = load?.loopForecast,
        )
      }
    }
    onGlucoseProcessed()
    // Only persist readings near a locally recorded action, after urgent glucose/alerts.
    runCatching {
      GlucoseWidgetCredentialStore.withConfigurationLock {
        if (GlucoseWidgetCredentialStore.readSyncConfiguration(context) == configuration) {
          val store = MealStore.open(context, configuration)
          if (store != null) {
            val now = System.currentTimeMillis()
            store.capture(GlucoseWidgetUpdater.mealHistory(context), now)
            MealUploadWorker.recover(context, store)
          }
        }
      }
    }
    fun publishDaily(result: WidgetDailySyncResult) {
      GlucoseWidgetCredentialStore.withConfigurationLock {
        if (GlucoseWidgetCredentialStore.readSyncConfiguration(context) == configuration &&
          GlucoseWidgetUpdater.getRangeThresholds(context) == Pair(low, high)) {
          WidgetDailySummaryStore.save(context, configuration, result)
          GlucoseWidgetUpdater.updateWidgets(context)
        }
      }
    }
    val daily = runCatching {
      WidgetDailySummaryStore.fetch(context, configuration, low, high, fetch = guardedFetch,
        onReadings = { publishHistory(context, configuration, it) }, onProgress = ::publishDaily)
    }.getOrNull()
    if (daily != null) publishDaily(daily)
    return true
  }

  private fun publishHistory(context: Context, source: WidgetSyncConfiguration.Ready, points: List<WidgetEntryPoint>) {
    GlucoseWidgetCredentialStore.withConfigurationLock {
      if (GlucoseWidgetCredentialStore.readSyncConfiguration(context) == source &&
        GlucoseWidgetUpdater.backfillHistory(context, points)) GlucoseWidgetUpdater.updateWidgets(context)
    }
  }

  /** A range tap renders from cache first. Recover from an old cache or a server-side row cap. */
  fun fillGraphHistoryIfNeeded(context: Context, hours: Int) = launchAsync(context) { app ->
    val source = GlucoseWidgetCredentialStore.readSyncConfiguration(app) as? WidgetSyncConfiguration.Ready
      ?: return@launchAsync
    val missing = GlucoseWidgetUpdater.missingHistory(app, hours) ?: return@launchAsync
    if (!historyRefresh.claim(source, GlucoseWidgetUpdater.getRangeThresholds(app), SystemClock.elapsedRealtime())) return@launchAsync
    val points = fetchOlderWidgetHistory(missing, source) { url, secret ->
      if (GlucoseWidgetCredentialStore.readSyncConfiguration(app) == source) fetchWidgetJsonArray(url, secret) else null
    }
    publishHistory(app, source, points)
  }

  fun syncAsync(context: Context) = launchAsync(context) { syncOnce(it) }

  private fun launchAsync(context: Context, work: (Context) -> Unit) {
    val appContext = context.applicationContext
    val job = CoroutineScope(Dispatchers.IO).launch(start = CoroutineStart.LAZY) {
      runCatching { work(appContext) }
    }
    synchronized(asyncJobs) { asyncJobs.add(job) }
    job.invokeOnCompletion { synchronized(asyncJobs) { asyncJobs.remove(job) } }
    job.start()
  }

  fun cancelAsync() {
    synchronized(asyncJobs) { asyncJobs.toList().forEach { it.cancel() } }
  }

  private fun fetchRecentEntries(baseUrl: String, secret: String?, sparklineHours: Int, fetch: (String, String?) -> JSONArray?): JSONArray? {
    val safeHours = sparklineHours.coerceIn(1, 12)
    val count = (safeHours * 12 + 6).coerceIn(24, 180)
    val url = "${baseUrl.trimEnd('/')}/api/v1/entries.json?count=${count}"
    return fetch(url, secret)
  }
}

/** Repeated foreground renders do not create repeated history downloads; changed settings retry immediately. */
internal class WidgetDailyRefreshThrottle {
  private var previous: Pair<WidgetSyncConfiguration.Ready, Pair<Int, Int>>? = null
  private var attemptedAtMs = 0L

  @Synchronized fun claim(configuration: WidgetSyncConfiguration.Ready, thresholds: Pair<Int, Int>, elapsedMs: Long): Boolean {
    val key = Pair(configuration, thresholds)
    if (previous == key && elapsedMs - attemptedAtMs in 0 until 60_000L) return false
    previous = key
    attemptedAtMs = elapsedMs
    return true
  }
}
