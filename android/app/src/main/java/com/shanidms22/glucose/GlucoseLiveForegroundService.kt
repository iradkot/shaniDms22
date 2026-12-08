package com.shanidms22.glucose

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.shanidms22.MainActivity
import com.shanidms22.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Keeps glucose monitoring alive while the app is closed: widgets, the live notification and
 * glucose alerts. It uses the special-use type because data-sync services are limited to six
 * hours a day on Android 15 and cannot be started after a reboot.
 */
class GlucoseLiveForegroundService : Service() {
  private val serviceJob: Job = SupervisorJob()
  private val scope = CoroutineScope(Dispatchers.IO + serviceJob)
  private var syncLoopJob: Job? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    isRunning = enterForeground()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Every startForegroundService() call must be answered with startForeground().
    if (!enterForeground()) {
      // Android refused (for example, a background start it no longer allows). The exact
      // refresh alarm keeps checking glucose and tries the service again later.
      isRunning = false
      stopSelf()
      return START_NOT_STICKY
    }
    isRunning = true
    if (syncLoopJob?.isActive != true) {
      syncLoopJob = scope.launch {
        while (isActive) {
          runCatching { syncOnce(applicationContext) }
          delay(60_000L)
        }
      }
    }

    return START_STICKY
  }

  /** Android 15 calls this when a time-limited service type runs out; stop cleanly. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    isRunning = false
    scope.cancel()
    super.onDestroy()
  }

  /**
   * Stopping a service started with startForegroundService() before startForeground() succeeds
   * still crashes the app, so try the manifest's own type as a second attempt.
   */
  private fun enterForeground(): Boolean {
    val notification = runCatching { buildNotification() }.getOrNull() ?: return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val typed = runCatching {
        ServiceCompat.startForeground(
          this,
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
        )
      }
      if (typed.isSuccess) return true
    }
    return runCatching { startForeground(NOTIFICATION_ID, notification) }.isSuccess
  }

  private fun buildNotification(): Notification {
    createChannel()

    val launchIntent = Intent(this, MainActivity::class.java)
    val pendingIntent = PendingIntent.getActivity(
      this,
      91,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(getString(R.string.glucose_monitoring_title))
      .setContentText(getString(R.string.glucose_monitoring_text))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(pendingIntent)
      .build()
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    // Re-creating an existing channel only renames it; the person's channel settings stay.
    val channel = NotificationChannel(CHANNEL_ID, getString(R.string.glucose_monitoring_channel_name), NotificationManager.IMPORTANCE_LOW)
    channel.description = getString(R.string.glucose_monitoring_channel_description)
    channel.setShowBadge(false)
    nm.createNotificationChannel(channel)
  }

  companion object {
    private const val CHANNEL_ID = "glucose_live_mode"
    private const val NOTIFICATION_ID = 220023

    @Volatile
    var isRunning: Boolean = false
      private set

    fun start(context: Context): Boolean {
      return runCatching {
        val intent = Intent(context, GlucoseLiveForegroundService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      }.isSuccess
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, GlucoseLiveForegroundService::class.java))
    }

    private fun syncOnce(context: Context) {
      GlucoseWidgetSync.syncOnce(context)
    }
  }
}
