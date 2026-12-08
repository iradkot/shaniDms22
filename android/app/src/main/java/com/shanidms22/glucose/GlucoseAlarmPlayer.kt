package com.shanidms22.glucose

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * Rings like an alarm clock: the sound uses the alarm stream, so the ringer's silent and
 * vibrate modes do not mute it. It loops until stopped or until [maxDurationMs] passes.
 */
internal object GlucoseAlarmPlayer {
  const val ALARM_DURATION_MS = 5L * 60L * 1000L
  const val TEST_DURATION_MS = 5L * 1000L
  private const val WAKE_LOCK_TAG = "shanidms22:glucose-alarm"
  private val VIBRATION_PATTERN = longArrayOf(0L, 700L, 500L)

  private val handler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var focusRequest: AudioFocusRequest? = null
  private var restoreAlarmVolume: Int? = null
  private var appContext: Context? = null
  private val stopRunnable = Runnable { appContext?.let { stop(it) } }

  private val alarmAudioAttributes: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ALARM)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
    .build()

  @Synchronized
  fun isRinging(): Boolean = player != null || vibrator != null

  @Synchronized
  fun start(context: Context, configuredSoundUri: String?, maxDurationMs: Long = ALARM_DURATION_MS) {
    val app = context.applicationContext ?: context
    stop(app)
    appContext = app
    acquireWakeLock(app, maxDurationMs + 10_000L)
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    if (audio != null) {
      ensureAudibleAlarmVolume(audio)
      requestFocus(audio)
    }
    player = candidateSounds(app, configuredSoundUri).firstNotNullOfOrNull { uri -> preparePlayer(app, uri) }
    runCatching { player?.start() }.onFailure { releasePlayer() }
    startVibration(app)
    handler.removeCallbacks(stopRunnable)
    handler.postDelayed(stopRunnable, maxDurationMs)
  }

  @Synchronized
  fun stop(context: Context) {
    handler.removeCallbacks(stopRunnable)
    releasePlayer()
    runCatching { vibrator?.cancel() }
    vibrator = null
    val audio = (context.applicationContext ?: context).getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    if (audio != null) {
      abandonFocus(audio)
      restoreAlarmVolume?.let { runCatching { audio.setStreamVolume(AudioManager.STREAM_ALARM, it, 0) } }
    }
    restoreAlarmVolume = null
    wakeLock?.let { lock -> runCatching { if (lock.isHeld) lock.release() } }
    wakeLock = null
  }

  /** The chosen sound first, then the phone's default alarm, ringtone, and notification sounds. */
  private fun candidateSounds(context: Context, configured: String?): List<Uri> = listOfNotNull(
    configured?.let { runCatching { Uri.parse(it) }.getOrNull() },
    runCatching { RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_ALARM) }.getOrNull(),
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
  ).distinct()

  private fun preparePlayer(context: Context, uri: Uri): MediaPlayer? {
    val candidate = MediaPlayer()
    return try {
      candidate.setAudioAttributes(alarmAudioAttributes)
      candidate.setDataSource(context, uri)
      candidate.isLooping = true
      candidate.prepare()
      candidate
    } catch (_: Throwable) {
      runCatching { candidate.release() }
      null
    }
  }

  private fun releasePlayer() {
    player?.let { current ->
      runCatching { if (current.isPlaying) current.stop() }
      runCatching { current.release() }
    }
    player = null
  }

  /** A muted alarm stream would defeat the purpose; raise it to half volume while ringing. */
  private fun ensureAudibleAlarmVolume(audio: AudioManager) {
    runCatching {
      val current = audio.getStreamVolume(AudioManager.STREAM_ALARM)
      if (current == 0) {
        val target = (audio.getStreamMaxVolume(AudioManager.STREAM_ALARM) + 1) / 2
        audio.setStreamVolume(AudioManager.STREAM_ALARM, target.coerceAtLeast(1), 0)
        restoreAlarmVolume = current
      }
    }
  }

  private fun requestFocus(audio: AudioManager) {
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(alarmAudioAttributes)
          .build()
        audio.requestAudioFocus(request)
        focusRequest = request
      } else {
        @Suppress("DEPRECATION")
        audio.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
      }
    }
  }

  private fun abandonFocus(audio: AudioManager) {
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        focusRequest?.let { audio.abandonAudioFocusRequest(it) }
      } else {
        @Suppress("DEPRECATION")
        audio.abandonAudioFocus(null)
      }
    }
    focusRequest = null
  }

  private fun startVibration(context: Context) {
    val device = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
      }
    }.getOrNull()?.takeIf { it.hasVibrator() } ?: return
    runCatching {
      when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> device.vibrate(
          VibrationEffect.createWaveform(VIBRATION_PATTERN, 0),
          VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM),
        )
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> @Suppress("DEPRECATION") device.vibrate(
          VibrationEffect.createWaveform(VIBRATION_PATTERN, 0),
          alarmAudioAttributes,
        )
        else -> @Suppress("DEPRECATION") device.vibrate(VIBRATION_PATTERN, 0, alarmAudioAttributes)
      }
      vibrator = device
    }
  }

  private fun acquireWakeLock(context: Context, timeoutMs: Long) {
    runCatching {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
        setReferenceCounted(false)
        acquire(timeoutMs)
      }
    }
  }
}
