package com.shanidms22.glucose

import android.app.Activity
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableMap
import com.shanidms22.BuildConfig

class GlucoseLiveModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "GlucoseLiveModule"
  private var configurationRevision: Double? = null
  private var pendingSoundPick: Promise? = null

  private val activityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != REQUEST_PICK_ALARM_SOUND) return
      val promise = pendingSoundPick ?: return
      pendingSoundPick = null
      if (resultCode != Activity.RESULT_OK) {
        promise.resolve(null)
        return
      }
      val picked: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri::class.java)
      } else {
        @Suppress("DEPRECATION")
        data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
      }
      // The picker's "Default" entry means the phone's default alarm sound.
      val stored = picked?.takeUnless { it == RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) }
      GlucoseAlertStore.setAlarmSoundUri(reactApplicationContext, stored?.toString())
      promise.resolve(alarmSoundMap())
    }
  }

  init {
    reactContext.addActivityEventListener(activityListener)
  }

  @ReactMethod
  fun consumeWidgetDestination(promise: Promise) {
    promise.resolve(WidgetDestination.consume())
  }

  @ReactMethod
  fun updateLiveSurface(
    value: Int,
    trend: String?,
    timestampMs: Double,
    iob: Double,
    cob: Double,
    totalBasal: Double,
    totalBolus: Double,
    basalBolusRatio: Double,
    totalInsulin: Double,
    tir: Double,
    projected1: Double,
    projected2: Double,
    projected3: Double,
    low: Double,
    high: Double,
    iobTimestampMs: Double,
    cobTimestampMs: Double,
    sourceBaseUrl: String,
    sourceRevision: Double,
  ) {
    val alertSource = GlucoseWidgetCredentialStore.withConfigurationLock {
      val active = GlucoseWidgetCredentialStore.readSyncConfiguration(reactApplicationContext)
      if (sourceRevision != configurationRevision || active !is WidgetSyncConfiguration.Ready ||
        !widgetForecastAccountMatches(active.baseUrl, sourceBaseUrl)) return@withConfigurationLock null
      val nowMs = System.currentTimeMillis()
      val ts = timestampMs.toLong()
      if (ts <= 0L || ts > nowMs || value <= 0) return@withConfigurationLock null
      val iobTime = iobTimestampMs.toLong().takeIf { widgetTimestampIsFresh(it, nowMs) }
      val cobTime = cobTimestampMs.toLong().takeIf { widgetTimestampIsFresh(it, nowMs) }
      val iobSafe = iob.takeIf { it.isFinite() && kotlin.math.abs(it) <= 100 && iobTime != null }
      val cobSafe = cob.takeIf { it.isFinite() && it in 0.0..1000.0 && cobTime != null }
      val totalBasalSafe = totalBasal.takeIf { it.isFinite() && it >= 0 }
      val totalBolusSafe = totalBolus.takeIf { it.isFinite() && it >= 0 }
      val basalBolusRatioSafe = basalBolusRatio.takeIf { it.isFinite() && it >= 0 }
      val totalInsulinSafe = totalInsulin.takeIf { it.isFinite() && it >= 0 }
      val tirInt = tir.takeIf { it.isFinite() && it >= 0 && it <= 100 }?.toInt()
      val projected1Int = projected1.takeIf { it.isFinite() && it > 0 }?.toInt()
      val projected2Int = projected2.takeIf { it.isFinite() && it > 0 }?.toInt()
      val projected3Int = projected3.takeIf { it.isFinite() && it > 0 }?.toInt()
      val lowInt = low.takeIf { it.isFinite() && it > 0 }?.toInt()
      val highInt = high.takeIf { it.isFinite() && it > 0 }?.toInt()
      try {
        GlucoseWidgetUpdater.save(
          reactApplicationContext,
          value,
          trend,
          ts,
          iobSafe,
          cobSafe,
          totalBasalSafe,
          totalBolusSafe,
          basalBolusRatioSafe,
          totalInsulinSafe,
          tirInt,
          projected1Int,
          projected2Int,
          projected3Int,
          lowInt,
          highInt,
          iobTimestampMs = iobTime.takeIf { iobSafe != null },
          cobTimestampMs = cobTime.takeIf { cobSafe != null },
        )
        GlucoseWidgetUpdater.updateWidgets(reactApplicationContext)
        GlucoseWidgetUpdater.updateNotification(reactApplicationContext)
        GlucoseWidgetSync.refreshDailyIfNeeded(reactApplicationContext)
      } catch (_: Throwable) {
        // Prevent native widget failures from crashing app process.
      }
      active.sourceIdentity to ts
    } ?: return
    // The open app may see a reading before the background loop does; alert on it at once.
    // Outside the configuration lock: notifying and preparing an alarm sound can be slow.
    runCatching {
      GlucoseAlertEngine.onGlucoseSample(
        reactApplicationContext,
        alertSource.first,
        NativeAlertSample(value, alertSource.second, nativeAlertDirectionFromSymbol(trend)),
      )
    }
  }

  /**
   * Whether native code is checking this Workspace's rules: background sync must be able to
   * read glucose, and the stored rules must belong to this Workspace and its source.
   */
  @ReactMethod
  fun getGlucoseAlertingStatus(workspaceScopeId: String?, promise: Promise) {
    runCatching {
      val sync = GlucoseWidgetCredentialStore.readSyncConfiguration(reactApplicationContext)
        as? WidgetSyncConfiguration.Ready
      val rules = GlucoseAlertStore.readConfiguration(reactApplicationContext)
      val active = sync != null && rules != null && !sync.sourceIdentity.isNullOrBlank() &&
        rules.sourceIdentity == sync.sourceIdentity && rules.workspaceScopeId == workspaceScopeId
      Arguments.createMap().apply {
        putBoolean("backgroundSyncReady", sync != null)
        putBoolean("alertsActive", active)
      }
    }
      .onSuccess { promise.resolve(it) }
      .onFailure { promise.reject("alerting_status_unavailable", "Alert status could not be read.", it) }
  }

  /**
   * Receives the active Workspace's alert rules (JSON, see androidGlucoseAlerts.ts).
   * Null or invalid input clears them. Native evaluates them on every background refresh.
   */
  @ReactMethod
  fun configureGlucoseAlerts(configurationJson: String?) {
    runCatching {
      val changed = GlucoseAlertStore.writeConfiguration(reactApplicationContext, configurationJson)
      if (changed) {
        // Faster checks and the monitoring service depend on whether any rule is on.
        GlucoseSyncScheduler.scheduleFromPrefs(reactApplicationContext)
      }
    }
  }

  @ReactMethod
  fun evaluateGlucoseForecastRules(workspaceScopeId: String, sourceIdentity: String, statusJson: String) {
    if (!BuildConfig.SHANI_LOOP_FORECAST_ALERTS_ENABLED) return
    runCatching {
      val nowMs = System.currentTimeMillis()
      val forecast = parseWidgetLoad(org.json.JSONArray().put(org.json.JSONObject(statusJson)), nowMs).loopForecast
        ?: return
      GlucoseAlertEngine.onGlucoseSample(
        reactApplicationContext, sourceIdentity, sample = null, nowMs = nowMs,
        forecast = forecast, workspaceScopeId = workspaceScopeId,
      )
    }
  }

  @ReactMethod
  fun getPendingGlucoseAlertOccurrences(promise: Promise) {
    runCatching { GlucoseAlertStore.pendingOccurrencesJson(reactApplicationContext) }
      .onSuccess { promise.resolve(it) }
      .onFailure { promise.reject("alert_occurrences_unavailable", "Alert history could not be read.", it) }
  }

  @ReactMethod
  fun acknowledgeGlucoseAlertOccurrences(ids: ReadableArray) {
    val values = (0 until ids.size()).mapNotNull { ids.getString(it) }.toSet()
    runCatching { GlucoseAlertStore.acknowledgeOccurrences(reactApplicationContext, values) }
  }

  @ReactMethod
  fun getAlarmSound(promise: Promise) {
    runCatching { alarmSoundMap() }
      .onSuccess { promise.resolve(it) }
      .onFailure { promise.reject("alarm_sound_unavailable", "The alarm sound could not be read.", it) }
  }

  @ReactMethod
  fun pickAlarmSound(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("no_activity", "The sound picker needs the app to be open.")
      return
    }
    pendingSoundPick?.resolve(null)
    pendingSoundPick = promise
    val current = GlucoseAlertStore.alarmSoundUri(reactApplicationContext)?.let(Uri::parse)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
      putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALARM)
      putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
      putExtra(RingtoneManager.EXTRA_RINGTONE_DEFAULT_URI, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
      putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
      putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, current)
    }
    try {
      activity.startActivityForResult(intent, REQUEST_PICK_ALARM_SOUND)
    } catch (error: Throwable) {
      pendingSoundPick = null
      promise.reject("picker_unavailable", "This phone has no sound picker.", error)
    }
  }

  @ReactMethod
  fun testAlarm() {
    // Never cut a real alarm short with a five-second test.
    if (GlucoseAlarmPlayer.isRinging()) return
    GlucoseAlarmPlayer.start(
      reactApplicationContext,
      GlucoseAlertStore.alarmSoundUri(reactApplicationContext),
      GlucoseAlarmPlayer.TEST_DURATION_MS,
    )
  }

  @ReactMethod
  fun stopAlarm() {
    GlucoseAlarmPlayer.stop(reactApplicationContext)
  }

  @ReactMethod
  fun getBackgroundAlertStatus(promise: Promise) {
    runCatching {
      val context = reactApplicationContext
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      Arguments.createMap().apply {
        putBoolean("notificationsEnabled", NotificationManagerCompat.from(context).areNotificationsEnabled())
        putBoolean(
          "ignoringBatteryOptimizations",
          Build.VERSION.SDK_INT < Build.VERSION_CODES.M || power.isIgnoringBatteryOptimizations(context.packageName),
        )
        putBoolean(
          "exactAlarmsAllowed",
          Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms(),
        )
      }
    }
      .onSuccess { promise.resolve(it) }
      .onFailure { promise.reject("background_status_unavailable", "Background status could not be read.", it) }
  }

  /** Opens the system dialog that lets this app run without battery limits. */
  @ReactMethod
  fun requestIgnoreBatteryOptimizations(promise: Promise) {
    val context = reactApplicationContext
    val packageUri = Uri.parse("package:${context.packageName}")
    val opened = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && (
      startSettings(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri)) ||
        startSettings(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
      )
    promise.resolve(opened || startSettings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)))
  }

  @ReactMethod
  fun openExactAlarmSettings(promise: Promise) {
    val context = reactApplicationContext
    val packageUri = Uri.parse("package:${context.packageName}")
    val opened = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      startSettings(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, packageUri))
    promise.resolve(opened || startSettings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)))
  }

  @ReactMethod
  fun openNotificationSettings(promise: Promise) {
    val context = reactApplicationContext
    val opened = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && startSettings(
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
    )
    promise.resolve(
      opened || startSettings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))),
    )
  }

  private fun startSettings(intent: Intent): Boolean {
    val activity = reactApplicationContext.currentActivity
    return runCatching {
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        reactApplicationContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }.isSuccess
  }

  private fun alarmSoundMap(): WritableMap {
    val context = reactApplicationContext
    val configured = GlucoseAlertStore.alarmSoundUri(context)
    val uri = configured?.let(Uri::parse) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    val title = runCatching { RingtoneManager.getRingtone(context, uri)?.getTitle(context) }.getOrNull()
    return Arguments.createMap().apply {
      if (configured == null) putNull("uri") else putString("uri", configured)
      putBoolean("isDefault", configured == null)
      if (title.isNullOrBlank()) putNull("title") else putString("title", title)
    }
  }

  @ReactMethod
  fun clearLiveSurface() {
    GlucoseWidgetUpdater.clear(reactApplicationContext)
  }

  @ReactMethod
  fun updateForecastSnapshot(accountBaseUrl: String, snapshotJson: String) {
    runCatching {
      GlucoseWidgetUpdater.saveForecast(reactApplicationContext, accountBaseUrl, snapshotJson)
      GlucoseWidgetUpdater.updateWidgets(reactApplicationContext)
    }
  }

  @ReactMethod
  fun setWidgetThresholds(low: Double, high: Double) {
    val lowInt = low.takeIf { it.isFinite() && it > 0 }?.toInt()
    val highInt = high.takeIf { it.isFinite() && it > 0 }?.toInt()
    GlucoseWidgetUpdater.setThresholds(reactApplicationContext, lowInt, highInt)
    GlucoseWidgetSync.refreshDailyIfNeeded(reactApplicationContext)
  }

  @ReactMethod
  fun configureBackgroundSync(baseUrl: String?, apiSecretSha1: String?, enabled: Boolean, sourceRevision: Double, ownerUserId: String?, sourceIdentity: String?) {
    GlucoseWidgetCredentialStore.withConfigurationLock {
      if (GlucoseWidgetCredentialStore.isOwnerDeleted(reactApplicationContext, ownerUserId)) return@withConfigurationLock
      if (!sourceRevision.isFinite() || sourceRevision < 0 ||
        configurationRevision?.let { sourceRevision < it } == true) return@withConfigurationLock
      configurationRevision = sourceRevision
      GlucoseSyncScheduler.configure(
        context = reactApplicationContext,
        baseUrl = baseUrl,
        apiSecretSha1 = apiSecretSha1,
        enabled = enabled,
        ownerUserId = ownerUserId,
        sourceIdentity = sourceIdentity,
      )
    }
  }

  @ReactMethod
  fun deleteAccountData(ownerUserId: String, sourceIdentities: ReadableArray, promise: Promise) {
    val sources = (0 until sourceIdentities.size()).mapNotNull { sourceIdentities.getString(it) }.toSet()
    Thread {
      try {
        GlucoseWidgetCredentialStore.withConfigurationLock {
          if (GlucoseWidgetCredentialStore.deleteAccount(reactApplicationContext, ownerUserId, sources)) {
            configurationRevision = null
          }
        }
        promise.resolve(null)
      } catch (error: Throwable) {
        promise.reject("native_account_cleanup_failed", "Native account cleanup must be retried.", error)
      }
    }.start()
  }

  @ReactMethod
  fun setLiveModeEnabled(enabled: Boolean) {
    GlucoseSyncScheduler.setLiveModeEnabled(reactApplicationContext, enabled)
  }

  @ReactMethod
  fun setWidgetRangeHours(hours: Double) {
    val intHours = hours.toInt().coerceIn(1, 12)
    val prefs = reactApplicationContext.getSharedPreferences(GlucoseSyncWorker.PREFS, Context.MODE_PRIVATE)
    prefs.edit().putInt(GlucoseSyncWorker.KEY_SPARKLINE_HOURS, intHours).apply()
    try {
      GlucoseSyncScheduler.requestImmediateRefresh(reactApplicationContext)
    } catch (_: Throwable) {
      // Best effort.
    }
  }

  @ReactMethod
  fun setWidgetChartStyle(style: String?) {
    GlucoseWidgetUpdater.setSparklineStyle(reactApplicationContext, style)
  }

  companion object {
    private const val REQUEST_PICK_ALARM_SOUND = 22_031
  }
}
