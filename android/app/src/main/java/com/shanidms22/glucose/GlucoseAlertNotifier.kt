package com.shanidms22.glucose

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.shanidms22.MainActivity
import com.shanidms22.R
import java.math.BigDecimal
import java.math.RoundingMode
import kotlin.math.abs
import kotlin.math.ceil

/** Posts glucose alert notifications. In alarm mode it also starts the ringing sound. */
internal object GlucoseAlertNotifier {
  // The sound, vibration and silent IDs match the channels the JavaScript notifier created,
  // so any channel settings a person already changed are kept.
  private const val CHANNEL_ALARM = "glucose-rule-alarms-v1"
  private const val CHANNEL_SOUND = "glucose-rule-alerts-sound-v2"
  private const val CHANNEL_VIBRATE = "glucose-rule-alerts-vibrate-v2"
  private const val CHANNEL_SILENT = "glucose-rule-alerts-silent-v2"
  private const val NOTIFICATION_ID_BASE = 230_000
  private const val NOTIFICATION_ID_RANGE = 10_000

  private data class Copy(
    val title: String,
    val alarmTitle: String,
    val stop: String,
    val snoozeMinutes: (Int) -> String,
    val channelAlarm: String,
    val channelSound: String,
    val channelVibrate: String,
    val channelSilent: String,
  )

  private val EN = Copy(
    title = "Glucose alert",
    alarmTitle = "Glucose alarm",
    stop = "Stop",
    snoozeMinutes = { minutes -> if (minutes >= 60) "Snooze ${minutes / 60}h" else "Snooze ${minutes}m" },
    channelAlarm = "Glucose alarms · ring even on silent",
    channelSound = "Glucose alerts · sound and vibration",
    channelVibrate = "Glucose alerts · vibration only",
    channelSilent = "Glucose alerts · silent",
  )

  private val HE = Copy(
    title = "התראת סוכר",
    alarmTitle = "אזעקת סוכר",
    stop = "עצירה",
    snoozeMinutes = { minutes -> if (minutes >= 60) "נודניק ${minutes / 60} שע׳" else "נודניק $minutes דק׳" },
    channelAlarm = "אזעקות סוכר · מצלצלות גם במצב שקט",
    channelSound = "התראות סוכר · צליל ורטט",
    channelVibrate = "התראות סוכר · רטט בלבד",
    channelSilent = "התראות סוכר · שקט",
  )

  private fun copyFor(locale: String): Copy = if (locale == "he") HE else EN

  private fun directionSymbol(direction: String?): String = when (direction) {
    null, "" -> "—"
    "DoubleDown" -> "↓↓"
    "SingleDown" -> "↓"
    "FortyFiveDown" -> "↘"
    "Flat" -> "→"
    "FortyFiveUp" -> "↗"
    "SingleUp" -> "↑"
    "DoubleUp" -> "↑↑"
    else -> direction
  }

  fun notificationIdFor(ruleId: String): Int = NOTIFICATION_ID_BASE + abs(ruleId.hashCode() % NOTIFICATION_ID_RANGE)

  data class AlertText(val title: String, val body: String)

  data class ForecastNotification(val ruleId: String, val text: AlertText)

  fun forecastNotification(locale: String, trigger: NativeForecastTrigger, nowMs: Long): ForecastNotification {
    val (rule, point) = trigger
    // Keep the displayed estimate on the same side of the threshold as the raw value.
    val rounding = if (point.rawSgv > rule.upperBoundMgDl) RoundingMode.CEILING else RoundingMode.FLOOR
    val value = BigDecimal.valueOf(point.rawSgv).setScale(1, rounding).stripTrailingZeros().toPlainString()
    val minutes = ceil((point.ts - nowMs) / 60_000.0).toInt()
    val condition = forecastConditionLabel(rule, locale)
    val body = if (locale == "he") {
      "לפי תחזית Loop, הסוכר צפוי להגיע ל־$value mg/dL בעוד כ־$minutes דקות ($condition)."
    } else {
      "Loop estimates $value mg/dL in about $minutes min ($condition)."
    }
    return ForecastNotification(rule.id, AlertText(rule.name, body))
  }

  private fun forecastConditionLabel(rule: NativeAlertRule, locale: String): String = when (rule.condition) {
    NativeAlertCondition.BELOW -> if (locale == "he") "מתחת ל־${rule.lowerBoundMgDl}" else "below ${rule.lowerBoundMgDl}"
    NativeAlertCondition.ABOVE -> if (locale == "he") "מעל ${rule.upperBoundMgDl}" else "above ${rule.upperBoundMgDl}"
    NativeAlertCondition.OUTSIDE_RANGE -> {
      val range = "${rule.lowerBoundMgDl}–${rule.upperBoundMgDl}"
      if (locale == "he") "מחוץ לטווח $range" else "outside $range"
    }
  }

  fun deliver(
    context: Context,
    configuration: NativeAlertConfiguration,
    rules: List<NativeAlertRule>,
    sample: NativeAlertSample?,
    forecasts: List<ForecastNotification> = emptyList(),
  ) {
    if (rules.isEmpty() && forecasts.isEmpty()) return
    val mode = configuration.deliveryMode
    val copy = copyFor(configuration.locale)
    val channelId = ensureChannel(context, mode, copy)
    val title = if (mode == NativeAlertDeliveryMode.ALARM) copy.alarmTitle else copy.title
    if (sample != null) rules.forEach { rule ->
      val body = "${sample.sgv} mg/dL • ${directionSymbol(sample.direction)} • ${rule.name}"
      post(context, mode, copy, channelId, rule.id, AlertText(title, body))
    }
    forecasts.forEach { forecast ->
      val stateKey = forecastAlertStateKey(configuration, forecast.ruleId)
      post(context, mode, copy, channelId, stateKey, forecast.text)
    }
    if (mode == NativeAlertDeliveryMode.ALARM) {
      GlucoseAlarmPlayer.start(context, GlucoseAlertStore.alarmSoundUri(context))
    }
  }

  private fun post(
    context: Context,
    mode: NativeAlertDeliveryMode,
    copy: Copy,
    channelId: String,
    ruleId: String,
    text: AlertText,
  ) {
    val notificationId = notificationIdFor(ruleId)
    val alarm = mode == NativeAlertDeliveryMode.ALARM
    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(text.title)
      .setContentText(text.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text.body))
      .setContentIntent(openAppIntent(context, notificationId))
      .setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(if (alarm) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_REMINDER)
      .setPriority(if (alarm) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
    when (mode) {
      NativeAlertDeliveryMode.ALARM -> {
        // The channel has no sound: the alarm player rings instead. Not setSilent(), which
        // would also suppress the heads-up banner that carries the Stop button.
        builder.setDeleteIntent(actionIntent(context, GlucoseAlertActionReceiver.ACTION_STOP, ruleId, notificationId, 0))
        builder.addAction(0, copy.stop, actionIntent(context, GlucoseAlertActionReceiver.ACTION_STOP, ruleId, notificationId, 0))
        listOf(30, 60).forEach { minutes ->
          builder.addAction(0, copy.snoozeMinutes(minutes), actionIntent(context, GlucoseAlertActionReceiver.ACTION_SNOOZE, ruleId, notificationId, minutes))
        }
      }
      NativeAlertDeliveryMode.SOUND_AND_VIBRATE -> {
        builder.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
        builder.setVibrate(longArrayOf(0L, 300L, 500L))
        addSnoozeActions(context, builder, copy, ruleId, notificationId)
      }
      NativeAlertDeliveryMode.VIBRATE_ONLY -> {
        builder.setVibrate(longArrayOf(0L, 300L, 500L))
        addSnoozeActions(context, builder, copy, ruleId, notificationId)
      }
      NativeAlertDeliveryMode.SILENT -> {
        addSnoozeActions(context, builder, copy, ruleId, notificationId)
      }
    }
    try {
      NotificationManagerCompat.from(context).notify(notificationId, builder.build())
    } catch (_: SecurityException) {
      // Notifications are blocked. In alarm mode the sound still plays.
    }
  }

  private fun addSnoozeActions(context: Context, builder: NotificationCompat.Builder, copy: Copy, ruleId: String, notificationId: Int) {
    listOf(10, 20, 30).forEach { minutes ->
      builder.addAction(0, copy.snoozeMinutes(minutes), actionIntent(context, GlucoseAlertActionReceiver.ACTION_SNOOZE, ruleId, notificationId, minutes))
    }
  }

  fun cancel(context: Context, notificationId: Int) {
    runCatching { NotificationManagerCompat.from(context).cancel(notificationId) }
  }

  private fun openAppIntent(context: Context, requestCode: Int): PendingIntent {
    val intent = Intent(context, MainActivity::class.java).apply {
      action = ACTION_OPEN_FROM_ALERT
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun actionIntent(context: Context, action: String, ruleId: String, notificationId: Int, minutes: Int): PendingIntent {
    val intent = Intent(context, GlucoseAlertActionReceiver::class.java).apply {
      this.action = action
      putExtra(GlucoseAlertActionReceiver.EXTRA_RULE_ID, ruleId)
      putExtra(GlucoseAlertActionReceiver.EXTRA_NOTIFICATION_ID, notificationId)
      putExtra(GlucoseAlertActionReceiver.EXTRA_MINUTES, minutes)
    }
    // Each action of each notification needs its own request code or Android merges them.
    val requestCode = notificationId * 8 + when (action) {
      GlucoseAlertActionReceiver.ACTION_STOP -> 0
      else -> 1 + (minutes / 10).coerceIn(0, 6)
    }
    return PendingIntent.getBroadcast(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun ensureChannel(context: Context, mode: NativeAlertDeliveryMode, copy: Copy): String {
    val id = when (mode) {
      NativeAlertDeliveryMode.ALARM -> CHANNEL_ALARM
      NativeAlertDeliveryMode.SOUND_AND_VIBRATE -> CHANNEL_SOUND
      NativeAlertDeliveryMode.VIBRATE_ONLY -> CHANNEL_VIBRATE
      NativeAlertDeliveryMode.SILENT -> CHANNEL_SILENT
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return id
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(id) != null) return id
    val channel = when (mode) {
      NativeAlertDeliveryMode.ALARM -> NotificationChannel(id, copy.channelAlarm, NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        enableVibration(false)
      }
      NativeAlertDeliveryMode.SOUND_AND_VIBRATE -> NotificationChannel(id, copy.channelSound, NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
        enableVibration(true)
        vibrationPattern = longArrayOf(300L, 500L)
      }
      NativeAlertDeliveryMode.VIBRATE_ONLY -> NotificationChannel(id, copy.channelVibrate, NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        enableVibration(true)
        vibrationPattern = longArrayOf(300L, 500L)
      }
      NativeAlertDeliveryMode.SILENT -> NotificationChannel(id, copy.channelSilent, NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        enableVibration(false)
      }
    }
    channel.lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
    manager.createNotificationChannel(channel)
    return id
  }

  const val ACTION_OPEN_FROM_ALERT = "com.shanidms22.glucose.OPEN_FROM_ALERT"
}
