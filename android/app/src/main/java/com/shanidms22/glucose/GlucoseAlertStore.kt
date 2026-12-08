package com.shanidms22.glucose

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

/**
 * Device-local alert storage for the background evaluator.
 *
 * JavaScript owns the rules and pushes a copy here. Native owns evaluation state, snoozes,
 * and the queue of occurrences that JavaScript copies into the Update Center when it runs.
 */
internal object GlucoseAlertStore {
  private const val PREFS = "glucose_alert_prefs"
  private const val KEY_CONFIGURATION = "configuration_v1"
  private const val KEY_STATE = "state_v1"
  private const val KEY_PENDING = "pending_occurrences_v1"
  private const val KEY_ALARM_SOUND_URI = "alarm_sound_uri"
  private const val MAX_PENDING = 100
  private val lock = Any()

  private fun prefs(context: Context): SharedPreferences =
    (context.applicationContext ?: context).getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun readConfiguration(context: Context): NativeAlertConfiguration? =
    parseNativeAlertConfiguration(prefs(context).getString(KEY_CONFIGURATION, null))

  /** Returns true when the stored copy changed. Invalid input clears it (fail closed). */
  fun writeConfiguration(context: Context, raw: String?): Boolean = synchronized(lock) {
    val parsed = parseNativeAlertConfiguration(raw)
    val next = if (parsed == null) null else raw
    val previous = prefs(context).getString(KEY_CONFIGURATION, null)
    if (previous == next) return@synchronized false
    val editor = prefs(context).edit()
    if (next == null) editor.remove(KEY_CONFIGURATION) else editor.putString(KEY_CONFIGURATION, next)
    editor.commit()
    true
  }

  fun hasEnabledRules(context: Context): Boolean = readConfiguration(context)?.hasEnabledRules == true

  fun readState(context: Context): NativeAlertState =
    parseNativeAlertState(prefs(context).getString(KEY_STATE, null))

  fun writeState(context: Context, state: NativeAlertState) {
    prefs(context).edit().putString(KEY_STATE, nativeAlertStateToJson(state)).commit()
  }

  /** Read-modify-write of the evaluation state, serialized with snoozes from notifications. */
  fun <T> withStateLock(block: () -> T): T = synchronized(lock, block)

  fun snooze(context: Context, ruleId: String, untilMs: Long) = synchronized(lock) {
    val state = readState(context)
    writeState(context, state.copy(snoozedUntilMs = state.snoozedUntilMs + (ruleId to untilMs)))
  }

  fun appendOccurrences(context: Context, occurrences: List<NativeAlertOccurrence>) = synchronized(lock) {
    if (occurrences.isEmpty()) return@synchronized
    val existing = readPendingArray(context)
    occurrences.forEach { existing.put(nativeAlertOccurrenceToJson(it)) }
    val start = (existing.length() - MAX_PENDING).coerceAtLeast(0)
    val trimmed = JSONArray()
    for (index in start until existing.length()) trimmed.put(existing.get(index))
    prefs(context).edit().putString(KEY_PENDING, trimmed.toString()).commit()
  }

  fun pendingOccurrencesJson(context: Context): String = synchronized(lock) { readPendingArray(context).toString() }

  fun acknowledgeOccurrences(context: Context, ids: Set<String>) = synchronized(lock) {
    if (ids.isEmpty()) return@synchronized
    val existing = readPendingArray(context)
    val kept = JSONArray()
    for (index in 0 until existing.length()) {
      val item = existing.optJSONObject(index) ?: continue
      if (item.optString("id", "") !in ids) kept.put(item)
    }
    prefs(context).edit().putString(KEY_PENDING, kept.toString()).commit()
  }

  private fun readPendingArray(context: Context): JSONArray =
    runCatching { JSONArray(prefs(context).getString(KEY_PENDING, "[]") ?: "[]") }.getOrDefault(JSONArray())

  /** Null means the phone's default alarm sound. */
  fun alarmSoundUri(context: Context): String? =
    prefs(context).getString(KEY_ALARM_SOUND_URI, null)?.takeIf { it.isNotBlank() }

  fun setAlarmSoundUri(context: Context, uri: String?) {
    val editor = prefs(context).edit()
    if (uri.isNullOrBlank()) editor.remove(KEY_ALARM_SOUND_URI) else editor.putString(KEY_ALARM_SOUND_URI, uri)
    editor.commit()
  }

  /** Account deletion removes rules, state, and recorded glucose values. */
  fun clearForAccountDeletion(context: Context) {
    val cleared = prefs(context).edit()
      .remove(KEY_CONFIGURATION)
      .remove(KEY_STATE)
      .remove(KEY_PENDING)
      .commit()
    check(cleared) { "Alert data removal must be retried." }
  }
}
