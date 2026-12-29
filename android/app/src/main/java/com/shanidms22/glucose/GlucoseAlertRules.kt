package com.shanidms22.glucose

import com.shanidms22.BuildConfig
import org.json.JSONArray
import org.json.JSONObject

/**
 * Native copy of the JavaScript alert rule decision (`evaluateAlertRule`).
 *
 * The app's JavaScript cannot run while Android keeps the app closed, so the background
 * sync evaluates the same rules here. Keep both implementations in step; the parity cases
 * live in GlucoseAlertRulesTest.
 */
internal enum class NativeAlertDeliveryMode(val wire: String) {
  ALARM("alarm"),
  SOUND_AND_VIBRATE("sound-and-vibrate"),
  VIBRATE_ONLY("vibrate-only"),
  SILENT("silent");

  companion object {
    fun fromWire(value: String?): NativeAlertDeliveryMode? = entries.firstOrNull { it.wire == value }
  }
}

internal data class NativeAlertRule(
  val id: String,
  val name: String,
  val enabled: Boolean,
  val lowerBoundMgDl: Int,
  val upperBoundMgDl: Int,
  /** Local wall-clock minute, inclusive, 0 through 1439. */
  val activeFromMinute: Int,
  /** Local wall-clock minute, inclusive, 0 through 1439. A start after the end means overnight. */
  val activeToMinute: Int,
  /** Domain trend: any, double-down, single-down, forty-five-down, forty-five-up, single-up, double-up. */
  val trend: String,
  /** Latest trigger the app already recorded for this rule, if any. */
  val lastTriggeredAtMs: Long?,
) {
  // One-sided rules use the domain limits 1 and 1000 as inactive sentinels.
  val condition: NativeAlertCondition
    get() = when {
      upperBoundMgDl == 1000 && lowerBoundMgDl > 1 -> NativeAlertCondition.BELOW
      lowerBoundMgDl == 1 && upperBoundMgDl < 1000 -> NativeAlertCondition.ABOVE
      else -> NativeAlertCondition.OUTSIDE_RANGE
    }
}

internal enum class NativeAlertCondition { BELOW, ABOVE, OUTSIDE_RANGE }

internal data class NativeForecastAlertRule(
  val rule: NativeAlertRule,
  val minutes: Int,
)

internal data class NativeAlertConfiguration(
  /** Opaque product Workspace ID that owns the rules. */
  val workspaceScopeId: String,
  /** Opaque Nightscout source identity. Rules only apply to glucose from this source. */
  val sourceIdentity: String,
  val locale: String,
  val deliveryMode: NativeAlertDeliveryMode,
  val rules: List<NativeAlertRule>,
  val forecastRules: List<NativeForecastAlertRule> = emptyList(),
) {
  val hasEnabledForecastRules: Boolean get() = forecastRules.any { it.rule.enabled }
  val hasEnabledRules: Boolean get() = rules.any { it.enabled } || hasEnabledForecastRules
}

internal data class NativeAlertSample(val sgv: Int, val dateMs: Long, val direction: String?)

internal enum class NativeAlertDecision {
  TRIGGER,
  DISABLED,
  INVALID_OBSERVATION,
  INACTIVE_WINDOW,
  INSIDE_RANGE,
  TREND_MISMATCH,
  COOLDOWN,
}

/** Signed steepness: negative falls, positive rises. */
private val TREND_STEEPNESS = mapOf(
  "double-down" to -3,
  "single-down" to -2,
  "forty-five-down" to -1,
  "forty-five-up" to 1,
  "single-up" to 2,
  "double-up" to 3,
)

/** A directional rule means "at least this steep in that direction". */
internal fun nativeAlertTrendMatches(ruleTrend: String, observed: String?): Boolean {
  if (ruleTrend == "any") return true
  val required = TREND_STEEPNESS[ruleTrend] ?: return false
  val actual = TREND_STEEPNESS[observed] ?: return false
  return if (required < 0) actual <= required else actual >= required
}

/** Below this, glucose is urgently low and may break through a cooldown once. */
private const val URGENT_LOW_MG_DL = 54

/** Which strict limit is crossed: below (-1), above (1), or neither (0). */
private fun crossedSide(rule: NativeAlertRule, glucose: Double): Int = when {
  rule.condition != NativeAlertCondition.ABOVE && glucose < rule.lowerBoundMgDl -> -1
  rule.condition != NativeAlertCondition.BELOW && glucose > rule.upperBoundMgDl -> 1
  else -> 0
}

private fun isMinuteInWindow(minute: Int, from: Int, to: Int): Boolean =
  if (from <= to) minute in from..to else minute >= from || minute <= to

/** Strict limits: a value exactly on a configured boundary stays inside the range. */
internal fun evaluateNativeAlertRule(
  rule: NativeAlertRule,
  valueMgDl: Number,
  observationTrend: String?,
  evaluatedAtMs: Long,
  localMinuteOfDay: Int,
  cooldownMs: Long,
  lastTriggeredAtMs: Long?,
  /** Glucose at the latest trigger, when it is known. */
  lastTriggeredValueMgDl: Int? = null,
): NativeAlertDecision {
  if (!rule.enabled) return NativeAlertDecision.DISABLED
  val glucose = valueMgDl.toDouble()
  if (glucose !in 1.0..1000.0 || evaluatedAtMs <= 0) return NativeAlertDecision.INVALID_OBSERVATION
  if (!isMinuteInWindow(localMinuteOfDay, rule.activeFromMinute, rule.activeToMinute)) {
    return NativeAlertDecision.INACTIVE_WINDOW
  }
  val side = crossedSide(rule, glucose)
  if (side == 0) return NativeAlertDecision.INSIDE_RANGE
  if (!nativeAlertTrendMatches(rule.trend, observationTrend)) return NativeAlertDecision.TREND_MISMATCH
  // Firing again records a value below 54, so this happens once per cooldown.
  val becameUrgentLow = side < 0 && glucose < URGENT_LOW_MG_DL &&
    lastTriggeredValueMgDl != null && lastTriggeredValueMgDl >= URGENT_LOW_MG_DL
  if (!becameUrgentLow && cooldownMs > 0 && lastTriggeredAtMs != null && evaluatedAtMs - lastTriggeredAtMs < cooldownMs) {
    return NativeAlertDecision.COOLDOWN
  }
  return NativeAlertDecision.TRIGGER
}

/** Device-local evaluation state, kept separately from the rules JavaScript sends. */
internal data class NativeAlertState(
  /** Which Workspace and source [lastEvaluatedSampleMs] belongs to. */
  val scopeKey: String = "",
  val lastEvaluatedSampleMs: Long = 0L,
  val lastTriggeredAtMs: Map<String, Long> = emptyMap(),
  val snoozedUntilMs: Map<String, Long> = emptyMap(),
  /** Measured glucose at each entry of [lastTriggeredAtMs]. Forecast triggers have none. */
  val lastTriggeredValueMgDl: Map<String, Int> = emptyMap(),
)

internal data class NativeAlertPlan(
  val triggered: List<NativeAlertRule>,
  val observationTrend: String?,
  val nextState: NativeAlertState,
  val forecastTriggers: List<NativeForecastTrigger> = emptyList(),
)

internal data class NativeForecastTrigger(
  val rule: NativeAlertRule,
  val point: WidgetForecastPoint,
)

internal object NativeAlertTiming {
  const val COOLDOWN_MS = 20L * 60L * 1000L
  const val MAX_SAMPLE_AGE_MS = 10L * 60L * 1000L
  const val MAX_SAMPLE_FUTURE_SKEW_MS = 2L * 60L * 1000L
}

internal fun nativeAlertScopeKey(configuration: NativeAlertConfiguration): String =
  "${configuration.workspaceScopeId}|${configuration.sourceIdentity}"

internal fun forecastAlertStateKey(configuration: NativeAlertConfiguration, ruleId: String): String {
  // The migrated rule retains any outstanding cooldown or snooze from the old setting.
  val stateId = if (ruleId == LEGACY_FORECAST_RULE_ID) "predicted-low" else ruleId
  return "$stateId|${nativeAlertScopeKey(configuration)}"
}

/**
 * Evaluates a new measured sample and any fresh published forecast independently.
 * Returns null when there is no new measured sample and no forecast alert to record.
 */
internal fun planNativeAlerts(
  configuration: NativeAlertConfiguration,
  activeSourceIdentity: String?,
  state: NativeAlertState,
  sample: NativeAlertSample?,
  nowMs: Long,
  localMinuteOfDay: Int,
  forecast: WidgetForecastSeries? = null,
): NativeAlertPlan? {
  if (activeSourceIdentity.isNullOrBlank() || activeSourceIdentity != configuration.sourceIdentity) return null
  val scopeKey = nativeAlertScopeKey(configuration)
  val previousSampleMs = if (state.scopeKey == scopeKey) state.lastEvaluatedSampleMs else 0L
  val newSample = sample?.takeIf {
    it.dateMs > previousSampleMs &&
      nowMs - it.dateMs in -NativeAlertTiming.MAX_SAMPLE_FUTURE_SKEW_MS..NativeAlertTiming.MAX_SAMPLE_AGE_MS
  }
  val ruleIds = configuration.rules.mapTo(mutableSetOf()) { it.id }
  configuration.forecastRules.mapTo(ruleIds) { forecastAlertStateKey(configuration, it.rule.id) }
  // Background measured alerts may run before JavaScript finishes migrating the old setting.
  ruleIds.add(forecastAlertStateKey(configuration, LEGACY_FORECAST_RULE_ID))
  val snoozes = state.snoozedUntilMs.filter { (id, until) -> id in ruleIds && until > nowMs }
  val triggers = state.lastTriggeredAtMs.filterKeys { it in ruleIds }.toMutableMap()
  val triggerValues = state.lastTriggeredValueMgDl.filterKeys { it in triggers }.toMutableMap()
  fun shouldFire(rule: NativeAlertRule, glucose: Number, trend: String?, stateKey: String): Boolean {
    if (stateKey in snoozes) return false
    val last = listOfNotNull(rule.lastTriggeredAtMs, triggers[stateKey]).maxOrNull()
    return evaluateNativeAlertRule(
      rule, glucose, trend, nowMs, localMinuteOfDay, NativeAlertTiming.COOLDOWN_MS, last,
      // The app may have recorded a later trigger whose value is unknown here.
      triggerValues[stateKey].takeIf { triggers[stateKey] == last },
    ) == NativeAlertDecision.TRIGGER
  }
  val freshForecast = forecast?.takeIf {
    it.id == "loop" && it.alertSourceTimestampMs?.let { time -> widgetTimestampIsFresh(time, nowMs) } == true
  }
  val forecastTriggers = if (freshForecast == null) emptyList() else configuration.forecastRules.mapNotNull { forecastRule ->
    val rule = forecastRule.rule
    val stateKey = forecastAlertStateKey(configuration, rule.id)
    val maxAheadMs = forecastRule.minutes * 60_000L
    val future = freshForecast.points.filter { it.ts > nowMs }
    val inHorizon = future.count { it.ts - nowMs <= maxAheadMs }
    // One predicted point is noisy, so the next one must cross the same limit. It may lie
    // just past the horizon, which keeps the full warning time the person chose.
    val point = future.withIndex().firstOrNull { (index, point) ->
      val next = future.getOrNull(index + 1)
      index < inHorizon && point.rawSgv >= MIN_LOOP_FORECAST_GLUCOSE_MG_DL &&
        (inHorizon == 1 || (next != null && next.rawSgv >= MIN_LOOP_FORECAST_GLUCOSE_MG_DL &&
          crossedSide(rule, next.rawSgv) == crossedSide(rule, point.rawSgv))) &&
        shouldFire(rule, point.rawSgv, null, stateKey)
    }?.value ?: return@mapNotNull null
    NativeForecastTrigger(rule, point)
  }
  if (newSample == null && forecastTriggers.isEmpty()) return null
  val trend = nativeAlertObservationTrend(newSample?.direction)
  val fired = if (newSample == null) emptyList() else configuration.rules.filter { rule ->
    shouldFire(rule, newSample.sgv, trend, rule.id)
  }
  fired.forEach {
    triggers[it.id] = nowMs
    if (newSample != null) triggerValues[it.id] = newSample.sgv
  }
  forecastTriggers.forEach { triggers[forecastAlertStateKey(configuration, it.rule.id)] = nowMs }
  return NativeAlertPlan(
    triggered = fired,
    observationTrend = trend,
    nextState = NativeAlertState(scopeKey, newSample?.dateMs ?: previousSampleMs, triggers, snoozes, triggerValues),
    forecastTriggers = forecastTriggers,
  )
}

private val SCOPE_PATTERN = Regex("^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")
private val SOURCE_IDENTITY_PATTERN = Regex("^[a-f0-9]{40}$")
private val FORECAST_RULE_ID_PATTERN = Regex("^forecast_rule_[A-Za-z0-9_-]+$")
private const val FORECAST_MINUTES_KEY = "forecastMinutes"
private const val LEGACY_FORECAST_MINUTES_KEY = "predictedLowMinutes"
private const val LEGACY_LOW_THRESHOLD_MG_DL = 70
private const val LEGACY_FORECAST_RULE_ID = "forecast_rule_legacy"

private fun JSONObject.strictInt(key: String): Int? {
  val raw = opt(key) as? Number ?: return null
  val asDouble = raw.toDouble()
  if (!asDouble.isFinite() || asDouble % 1.0 != 0.0) return null
  return asDouble.toInt()
}

private fun JSONObject.strictLong(key: String): Long? {
  val raw = opt(key) as? Number ?: return null
  val asDouble = raw.toDouble()
  if (!asDouble.isFinite() || asDouble % 1.0 != 0.0 || asDouble <= 0) return null
  return raw.toLong()
}

/** Invalid rules are skipped, as the JavaScript evaluator skips rules it cannot decode. */
internal fun parseNativeAlertRule(json: JSONObject?): NativeAlertRule? {
  if (json == null) return null
  val id = json.optString("id", "").takeIf { it.isNotBlank() && it.length <= 512 } ?: return null
  val name = json.optString("name", "").trim().takeIf { it.isNotEmpty() && it.length <= 80 } ?: return null
  val enabled = json.opt("enabled") as? Boolean ?: return null
  val lower = json.strictInt("lowerBoundMgDl")?.takeIf { it in 1..1000 } ?: return null
  val upper = json.strictInt("upperBoundMgDl")?.takeIf { it in 1..1000 } ?: return null
  if (lower >= upper) return null
  val from = json.strictInt("activeFromMinute")?.takeIf { it in 0..1439 } ?: return null
  val to = json.strictInt("activeToMinute")?.takeIf { it in 0..1439 } ?: return null
  if (from == to) return null
  val trend = json.optString("trend", "").takeIf { it in NATIVE_ALERT_RULE_TRENDS } ?: return null
  return NativeAlertRule(id, name, enabled, lower, upper, from, to, trend, json.strictLong("lastTriggeredAtMs"))
}

private fun JSONObject.legacyForecastHorizonMinutes(): Int? =
  strictInt(LEGACY_FORECAST_MINUTES_KEY)?.takeIf { it == 5 || it == 10 }

private fun parseForecastAlertRule(json: JSONObject): NativeForecastAlertRule? {
  val rule = parseNativeAlertRule(json)?.takeIf { FORECAST_RULE_ID_PATTERN.matches(it.id) && it.trend == "any" }
    ?: return null
  val minutes = if (json.has(FORECAST_MINUTES_KEY)) {
    if (json.has(LEGACY_FORECAST_MINUTES_KEY)) return null
    // This range contains every valid Loop forecast value.
    if (rule.lowerBoundMgDl <= MIN_LOOP_FORECAST_GLUCOSE_MG_DL && rule.upperBoundMgDl == 1000) return null
    json.strictInt(FORECAST_MINUTES_KEY)?.takeIf { it == 5 || it == 10 || it == 15 }
  } else {
    // Older configurations could only forecast a low below 70 mg/dL.
    json.legacyForecastHorizonMinutes()?.takeIf {
      rule.lowerBoundMgDl == LEGACY_LOW_THRESHOLD_MG_DL && rule.upperBoundMgDl == 1000
    }
  } ?: return null
  return NativeForecastAlertRule(rule, minutes)
}

private fun parseForecastAlertRules(json: JSONObject, locale: String): List<NativeForecastAlertRule> {
  if (!BuildConfig.SHANI_LOOP_FORECAST_ALERTS_ENABLED) return emptyList()
  if (!json.has("forecastRules")) {
    // After an APK upgrade this configuration may still be the only copy available
    // to Android background jobs. Match the all-day rule the app will migrate.
    val minutes = json.legacyForecastHorizonMinutes() ?: return emptyList()
    val name = if (locale == "he") "תחזית סוכר נמוך" else "Predicted low glucose"
    val rule = NativeAlertRule(
      id = LEGACY_FORECAST_RULE_ID,
      name = name,
      enabled = true,
      lowerBoundMgDl = LEGACY_LOW_THRESHOLD_MG_DL,
      upperBoundMgDl = 1000,
      activeFromMinute = 0,
      activeToMinute = 1439,
      trend = "any",
      lastTriggeredAtMs = null,
    )
    return listOf(NativeForecastAlertRule(rule, minutes))
  }
  val forecasts = json.optJSONArray("forecastRules") ?: return emptyList()
  return (0 until minOf(forecasts.length(), 100)).mapNotNull {
    forecasts.optJSONObject(it)?.let(::parseForecastAlertRule)
  }.distinctBy { it.rule.id }
}

internal fun parseNativeAlertConfiguration(raw: String?): NativeAlertConfiguration? {
  if (raw.isNullOrBlank()) return null
  return runCatching {
    val json = JSONObject(raw)
    if (json.optInt("version", 0) != 1) return null
    val workspace = json.optString("workspaceScopeId", "").takeIf { SCOPE_PATTERN.matches(it) } ?: return null
    val source = json.optString("sourceIdentity", "").takeIf { SOURCE_IDENTITY_PATTERN.matches(it) } ?: return null
    val locale = if (json.optString("locale", "en") == "he") "he" else "en"
    val mode = NativeAlertDeliveryMode.fromWire(json.optString("deliveryMode", "")) ?: return null
    val array = json.optJSONArray("rules") ?: JSONArray()
    val rules = (0 until minOf(array.length(), 100)).mapNotNull {
      val candidate = array.optJSONObject(it) ?: return@mapNotNull null
      if (candidate.has(FORECAST_MINUTES_KEY) || candidate.has(LEGACY_FORECAST_MINUTES_KEY)) return@mapNotNull null
      parseNativeAlertRule(candidate)?.takeUnless { rule -> FORECAST_RULE_ID_PATTERN.matches(rule.id) }
    }.distinctBy { it.id }
    NativeAlertConfiguration(workspace, source, locale, mode, rules, parseForecastAlertRules(json, locale))
  }.getOrNull()
}

internal fun nativeAlertStateToJson(state: NativeAlertState): String = JSONObject()
  .put("scopeKey", state.scopeKey)
  .put("lastEvaluatedSampleMs", state.lastEvaluatedSampleMs)
  .put("lastTriggeredAtMs", JSONObject(state.lastTriggeredAtMs as Map<*, *>))
  .put("snoozedUntilMs", JSONObject(state.snoozedUntilMs as Map<*, *>))
  .put("lastTriggeredValueMgDl", JSONObject(state.lastTriggeredValueMgDl as Map<*, *>))
  .toString()

private fun JSONObject?.toLongMap(): Map<String, Long> {
  if (this == null) return emptyMap()
  val out = mutableMapOf<String, Long>()
  keys().forEach { key -> optLong(key, 0L).takeIf { it > 0 }?.let { out[key] = it } }
  return out
}

internal fun parseNativeAlertState(raw: String?): NativeAlertState {
  if (raw.isNullOrBlank()) return NativeAlertState()
  return runCatching {
    val json = JSONObject(raw)
    NativeAlertState(
      scopeKey = json.optString("scopeKey", ""),
      lastEvaluatedSampleMs = json.optLong("lastEvaluatedSampleMs", 0L).coerceAtLeast(0L),
      lastTriggeredAtMs = json.optJSONObject("lastTriggeredAtMs").toLongMap(),
      snoozedUntilMs = json.optJSONObject("snoozedUntilMs").toLongMap(),
      lastTriggeredValueMgDl = json.optJSONObject("lastTriggeredValueMgDl").toLongMap().mapValues { it.value.toInt() },
    )
  }.getOrDefault(NativeAlertState())
}

/** The minimum JavaScript needs to record an occurrence in the Update Center later. */
internal data class NativeAlertOccurrence(
  val id: String,
  val workspaceScopeId: String,
  val occurredAtMs: Long,
  val rule: NativeAlertRule,
  val valueMgDl: Int,
  val observationTrend: String?,
)

internal fun nativeAlertOccurrenceToJson(occurrence: NativeAlertOccurrence): JSONObject {
  val rule = occurrence.rule
  return JSONObject()
    .put("id", occurrence.id)
    .put("workspaceScopeId", occurrence.workspaceScopeId)
    .put("occurredAtMs", occurrence.occurredAtMs)
    .put("valueMgDl", occurrence.valueMgDl)
    .put("observationTrend", occurrence.observationTrend ?: JSONObject.NULL)
    .put(
      "rule",
      JSONObject()
        .put("id", rule.id)
        .put("name", rule.name)
        .put("lowerBoundMgDl", rule.lowerBoundMgDl)
        .put("upperBoundMgDl", rule.upperBoundMgDl)
        .put("activeFromMinute", rule.activeFromMinute)
        .put("activeToMinute", rule.activeToMinute)
        .put("trend", rule.trend),
    )
}
