package com.shanidms22.glucose

import com.shanidms22.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GlucoseAlertRulesTest {
  private val source = "a".repeat(40)
  private val nowMs = 1_725_667_200_000L

  private fun rule(
    id: String = "rule_1",
    lower: Int = 70,
    upper: Int = 1000,
    from: Int = 0,
    to: Int = 1439,
    trend: String = "any",
    enabled: Boolean = true,
    lastTriggeredAtMs: Long? = null,
  ) = NativeAlertRule(id, "Low", enabled, lower, upper, from, to, trend, lastTriggeredAtMs)

  private fun configuration(vararg rules: NativeAlertRule) =
    NativeAlertConfiguration("workspace_alpha", source, "en", NativeAlertDeliveryMode.ALARM, rules.toList())

  private fun decide(rule: NativeAlertRule, value: Int, trend: String? = null, minute: Int = 600, last: Long? = null) =
    evaluateNativeAlertRule(rule, value, trend, nowMs, minute, NativeAlertTiming.COOLDOWN_MS, last)

  @Test fun `pilot Loop alerts do not enable experimental widget forecasts`() {
    val channel = BuildConfig.SHANI_RELEASE_CHANNEL
    assertEquals(channel == "pilot" || channel == "development", BuildConfig.SHANI_LOOP_FORECAST_ALERTS_ENABLED)
    assertEquals(channel == "development", BuildConfig.SHANI_EXPERIMENTAL_FEATURES_ENABLED)
  }

  @Test fun `below, above and outside-range limits are strict like the app rule`() {
    assertEquals(NativeAlertDecision.TRIGGER, decide(rule(lower = 70, upper = 1000), 69))
    assertEquals(NativeAlertDecision.INSIDE_RANGE, decide(rule(lower = 70, upper = 1000), 70))
    assertEquals(NativeAlertDecision.TRIGGER, decide(rule(lower = 1, upper = 250), 251))
    assertEquals(NativeAlertDecision.INSIDE_RANGE, decide(rule(lower = 1, upper = 250), 250))
    assertEquals(NativeAlertDecision.TRIGGER, decide(rule(lower = 70, upper = 180), 181))
    assertEquals(NativeAlertDecision.TRIGGER, decide(rule(lower = 70, upper = 180), 69))
    assertEquals(NativeAlertDecision.INSIDE_RANGE, decide(rule(lower = 70, upper = 180), 120))
  }

  @Test fun `time windows include both ends and may cross midnight`() {
    val night = rule(from = 22 * 60, to = 7 * 60)
    assertEquals(NativeAlertDecision.TRIGGER, decide(night, 60, minute = 23 * 60))
    assertEquals(NativeAlertDecision.TRIGGER, decide(night, 60, minute = 7 * 60))
    assertEquals(NativeAlertDecision.INACTIVE_WINDOW, decide(night, 60, minute = 7 * 60 + 1))
    assertEquals(NativeAlertDecision.INACTIVE_WINDOW, decide(rule(from = 480, to = 600), 60, minute = 601))
  }

  @Test fun `trend, cooldown and disabled rules match the app rule`() {
    assertEquals(NativeAlertDecision.TREND_MISMATCH, decide(rule(trend = "single-down"), 60, trend = null))
    assertEquals(NativeAlertDecision.TRIGGER, decide(rule(trend = "single-down"), 60, trend = "single-down"))
    assertEquals(NativeAlertDecision.COOLDOWN, decide(rule(), 60, last = nowMs - NativeAlertTiming.COOLDOWN_MS + 1))
    assertEquals(NativeAlertDecision.TRIGGER, decide(rule(), 60, last = nowMs - NativeAlertTiming.COOLDOWN_MS))
    assertEquals(NativeAlertDecision.DISABLED, decide(rule(enabled = false), 60))
    assertEquals(NativeAlertDecision.INVALID_OBSERVATION, decide(rule(), 0))
  }

  @Test fun `a trend rule also fires for faster changes in the same direction`() {
    val falling = rule(trend = "single-down")
    assertEquals(NativeAlertDecision.TRIGGER, decide(falling, 60, trend = "double-down"))
    listOf("forty-five-down", "single-up", "double-up", null).forEach {
      assertEquals(NativeAlertDecision.TREND_MISMATCH, decide(falling, 60, trend = it))
    }
    val rising = rule(lower = 1, upper = 180, trend = "forty-five-up")
    listOf("forty-five-up", "single-up", "double-up").forEach {
      assertEquals(NativeAlertDecision.TRIGGER, decide(rising, 200, trend = it))
    }
    assertEquals(NativeAlertDecision.TREND_MISMATCH, decide(rising, 200, trend = "double-down"))
  }

  @Test fun `a low that becomes urgent alerts once more during the cooldown`() {
    fun step(state: NativeAlertState, sgv: Int, minute: Int): NativeAlertPlan {
      val at = nowMs + minute * 60_000L
      return planNativeAlerts(configuration(rule()), source, state, NativeAlertSample(sgv, at, null), at, 600)!!
    }
    val first = step(NativeAlertState(), 68, 0)
    val notUrgent = step(first.nextState, 54, 5)
    assertTrue(notUrgent.triggered.isEmpty())
    val restored = parseNativeAlertState(nativeAlertStateToJson(notUrgent.nextState))
    val urgent = step(restored, 53, 10)
    assertEquals(1, urgent.triggered.size)
    val again = step(step(urgent.nextState, 60, 15).nextState, 45, 20)
    assertTrue(again.triggered.isEmpty())
  }

  @Test fun `urgent low needs a known earlier value and a low rule`() {
    fun during(rule: NativeAlertRule, value: Int, earlier: Int?) =
      evaluateNativeAlertRule(rule, value, null, nowMs, 600, NativeAlertTiming.COOLDOWN_MS, nowMs - 60_000L, earlier)
    assertEquals(NativeAlertDecision.TRIGGER, during(rule(), 53, 54))
    assertEquals(NativeAlertDecision.COOLDOWN, during(rule(), 53, 53))
    assertEquals(NativeAlertDecision.COOLDOWN, during(rule(), 53, null))
    assertEquals(NativeAlertDecision.COOLDOWN, during(rule(lower = 1, upper = 40), 50, 60))
  }

  @Test fun `one predicted crossing is ignored unless the next point agrees`() {
    val config = configuration().copy(
      forecastRules = listOf(forecastRule(minutes = 15, lower = 70, upper = 180)),
    )
    fun plan(forecast: WidgetForecastSeries) =
      planNativeAlerts(config, source, NativeAlertState(), null, nowMs, 600, forecast)
    assertNull(plan(loopForecast(100.0, 65.0, 100.0, 100.0)))
    assertNull(plan(loopForecast(100.0, 65.0, 190.0, 100.0)))
    assertEquals(65.0, plan(loopForecast(100.0, 65.0, 64.0, 100.0))!!.forecastTriggers.single().point.rawSgv, 0.0)
    // The confirming point may fall just after the chosen horizon.
    assertEquals(65.0, plan(loopForecast(100.0, 90.0, 65.0, 60.0))!!.forecastTriggers.single().point.rawSgv, 0.0)
    assertNull(plan(loopForecast(100.0, 90.0, 80.0, 60.0, 55.0)))
    // A prediction with a single point in the horizon has nothing to confirm it.
    assertNotNull(plan(loopForecast(65.0)))
  }

  @Test fun `widget arrows alert trends and notification symbols agree on each Nightscout reading`() {
    val directions = listOf("DoubleDown", "SingleDown", "FortyFiveDown", "Flat", "FortyFiveUp", "SingleUp", "DoubleUp")
    val arrows = listOf("⇊", "↓", "↘", "→", "↗", "↑", "⇈")
    val trends = listOf("double-down", "single-down", "forty-five-down", null, "forty-five-up", "single-up", "double-up")
    val notifications = listOf("↓↓", "↓", "↘", "→", "↗", "↑", "↑↑")
    assertEquals(trends.filterNotNull().toSet() + "any", NATIVE_ALERT_RULE_TRENDS)
    fun widgetArrow(direction: String) = latestWidgetBgFromEntries(JSONArray().put(
      JSONObject().put("sgv", 110).put("date", nowMs).put("direction", direction)
    ), nowMs)!!.trend
    directions.forEachIndexed { index, direction ->
      val symbol = widgetArrow(direction)
      assertEquals(arrows[index], symbol)
      assertEquals(direction, nativeAlertDirectionFromSymbol(" $symbol "))
      assertEquals(trends[index], nativeAlertObservationTrend(direction))
      assertEquals(notifications[index], notificationDirectionSymbol(direction))
    }
    assertEquals("•", widgetArrow("NOT COMPUTABLE"))
    assertNull(nativeAlertObservationTrend("NOT COMPUTABLE"))
    assertNull(nativeAlertDirectionFromSymbol("•"))
    assertEquals("NOT COMPUTABLE", notificationDirectionSymbol("NOT COMPUTABLE"))
    assertEquals("—", notificationDirectionSymbol(null))
    assertEquals("—", notificationDirectionSymbol(""))
  }

  @Test fun `each reading is evaluated once and fires each matching rule`() {
    val config = configuration(rule(id = "low"), rule(id = "high", lower = 1, upper = 180))
    val sample = NativeAlertSample(sgv = 60, dateMs = nowMs - 60_000L, direction = "SingleDown")
    val plan = planNativeAlerts(config, source, NativeAlertState(), sample, nowMs, 600)
    assertNotNull(plan)
    assertEquals(listOf("low"), plan!!.triggered.map { it.id })
    assertEquals("single-down", plan.observationTrend)
    assertEquals(nowMs, plan.nextState.lastTriggeredAtMs["low"])
    assertNull(planNativeAlerts(config, source, plan.nextState, sample, nowMs + 1, 600))

    val nextReading = sample.copy(dateMs = sample.dateMs + 300_000L)
    val repeat = planNativeAlerts(config, source, plan.nextState, nextReading, nowMs + 300_000L, 605)
    assertEquals(emptyList<String>(), repeat!!.triggered.map { it.id })
  }

  @Test fun `history recorded by the app also starts the cooldown`() {
    val config = configuration(rule(lastTriggeredAtMs = nowMs - 60_000L))
    val sample = NativeAlertSample(60, nowMs - 30_000L, null)
    assertTrue(planNativeAlerts(config, source, NativeAlertState(), sample, nowMs, 600)!!.triggered.isEmpty())
  }

  @Test fun `snoozed rules stay quiet until the snooze ends`() {
    val config = configuration(rule(id = "low"))
    val state = NativeAlertState(snoozedUntilMs = mapOf("low" to nowMs + 60_000L))
    val sample = NativeAlertSample(60, nowMs - 30_000L, null)
    val snoozed = planNativeAlerts(config, source, state, sample, nowMs, 600)!!
    assertTrue(snoozed.triggered.isEmpty())
    assertEquals(nowMs + 60_000L, snoozed.nextState.snoozedUntilMs["low"])

    val later = sample.copy(dateMs = nowMs + 61_000L)
    val awake = planNativeAlerts(config, source, snoozed.nextState, later, nowMs + 90_000L, 602)!!
    assertEquals(listOf("low"), awake.triggered.map { it.id })
    assertNull(awake.nextState.snoozedUntilMs["low"])
  }

  private fun forecastRule(
    id: String = "forecast_rule_five",
    minutes: Int = 5,
    lower: Int = 70,
    upper: Int = 1000,
    from: Int = 0,
    to: Int = 1439,
    enabled: Boolean = true,
  ) = NativeForecastAlertRule(rule(id = id, lower = lower, upper = upper, from = from, to = to, enabled = enabled), minutes)

  @Test fun `published forecasts use raw values and separate inclusive horizons`() {
    val five = forecastRule()
    val ten = forecastRule(id = "forecast_rule_ten", minutes = 10)
    val config = configuration().copy(forecastRules = listOf(five, ten))
    val forecast = loopForecast(70.0, 69.8, 69.5)

    val low = NativeAlertSample(65, nowMs - 60_000L, "DoubleDown")
    val withoutForecast = planNativeAlerts(config, source, NativeAlertState(), low, nowMs, 600)!!
    assertTrue(withoutForecast.triggered.isEmpty())
    assertTrue(withoutForecast.forecastTriggers.isEmpty())

    val highAndRising = NativeAlertSample(180, nowMs, "DoubleUp")
    val measured = planNativeAlerts(config, source, withoutForecast.nextState, highAndRising, nowMs, 600)!!
    val plan = planNativeAlerts(config, source, measured.nextState, highAndRising, nowMs, 600, forecast)!!
    val trigger = plan.forecastTriggers.single()
    assertEquals(ten.rule.id, trigger.rule.id)
    assertEquals(69.8, trigger.point.rawSgv, 0.0)
    assertEquals(nowMs + 10 * 60_000L, trigger.point.ts)
    assertEquals(nowMs, plan.nextState.lastEvaluatedSampleMs)
    assertTrue(plan.triggered.isEmpty())
    assertNull(planNativeAlerts(config, source, plan.nextState, null, nowMs + 1, 600, forecast))
  }

  @Test fun `forecast rules detect lows highs and out of range glucose within their own horizons`() {
    val low = forecastRule(id = "forecast_rule_low", lower = 80)
    val high = forecastRule(id = "forecast_rule_high", minutes = 10, lower = 1, upper = 180)
    val range = forecastRule(id = "forecast_rule_range", minutes = 15, lower = 70, upper = 220)
    val shorterRange = range.copy(rule = range.rule.copy(id = "forecast_rule_short_range"), minutes = 10)
    val config = configuration().copy(forecastRules = listOf(low, high, range, shorterRange))
    val fallingReading = NativeAlertSample(65, nowMs, "DoubleDown")
    val forecast = loopForecast(79.9, 180.1, 220.1, 221.0)

    val plan = planNativeAlerts(config, source, NativeAlertState(), fallingReading, nowMs, 600, forecast)!!
    assertTrue(plan.triggered.isEmpty())
    assertEquals(listOf(low.rule.id, high.rule.id, range.rule.id), plan.forecastTriggers.map { it.rule.id })
    assertEquals(listOf(5, 10, 15).map { nowMs + it * 60_000L }, plan.forecastTriggers.map { it.point.ts })
  }

  @Test fun `forecast rules only consider future points strictly outside the range`() {
    val range = forecastRule(id = "forecast_rule_range", minutes = 10, lower = 70, upper = 180)
    val config = configuration().copy(forecastRules = listOf(range))
    val boundaries = loopForecast(70.0, 180.0, 220.0)
    val forecastWithPastPoints = boundaries.copy(
      points = listOf(WidgetForecastPoint(nowMs - 60_000L, 181), WidgetForecastPoint(nowMs, 69)) + boundaries.points,
    )
    assertNull(planNativeAlerts(config, source, NativeAlertState(), null, nowMs, 600, forecastWithPastPoints))

    val forecast = loopForecast(100.0, 69.9, 69.0)
    val plan = planNativeAlerts(config, source, NativeAlertState(), null, nowMs, 600, forecast)!!
    assertEquals(69.9, plan.forecastTriggers.single().point.rawSgv, 0.0)
  }

  @Test fun `forecast notifications explain the condition and preserve a narrow crossing when displayed`() {
    val high = forecastRule(lower = 1, upper = 180)
    val highPoint = WidgetForecastPoint(nowMs + 300_000L, 180, rawSgv = 180.01)
    val above = GlucoseAlertNotifier.forecastNotification("en", NativeForecastTrigger(high.rule, highPoint), nowMs)
    assertEquals("Loop estimates 180.1 mg/dL in about 5 min (above 180).", above.text.body)

    val range = forecastRule(lower = 70, upper = 180)
    val lowPoint = WidgetForecastPoint(nowMs + 300_000L, 70, rawSgv = 69.99)
    val outside = GlucoseAlertNotifier.forecastNotification("he", NativeForecastTrigger(range.rule, lowPoint), nowMs)
    assertEquals("לפי תחזית Loop, הסוכר צפוי להגיע ל־69.9 mg/dL בעוד כ־5 דקות (מחוץ לטווח 70–180).", outside.text.body)
  }

  @Test fun `each forecast rule respects its own hours and snooze and rejects stale forecasts`() {
    val five = forecastRule()
    val ten = forecastRule(id = "forecast_rule_ten", minutes = 10)
    val inactive = forecastRule(id = "forecast_rule_night", from = 1320, to = 420)
    val disabled = forecastRule(id = "forecast_rule_disabled", enabled = false)
    val config = configuration().copy(forecastRules = listOf(five, ten, inactive, disabled))
    val forecast = loopForecast(65.0)
    val id = forecastAlertStateKey(config, five.rule.id)
    val snoozed = NativeAlertState(snoozedUntilMs = mapOf(id to nowMs + 60_000L))
    val plan = planNativeAlerts(config, source, snoozed, null, nowMs, 600, forecast)!!
    assertEquals(listOf(ten.rule.id), plan.forecastTriggers.map { it.rule.id })
    assertNull(planNativeAlerts(config, "b".repeat(40), NativeAlertState(), null, nowMs, 600, forecast))
    assertNull(planNativeAlerts(config, source, NativeAlertState(), null, nowMs, 600,
      loopForecast(65.0, uploadedAtMs = nowMs - 15 * 60_000L)))
    val otherWorkspace = config.copy(workspaceScopeId = "workspace_beta")
    val otherPlan = planNativeAlerts(otherWorkspace, source, snoozed, null, nowMs, 600, forecast)!!
    assertEquals(listOf(five.rule.id, ten.rule.id), otherPlan.forecastTriggers.map { it.rule.id })
  }

  @Test fun `migrated forecast rule preserves device cooldown and snooze`() {
    val migrated = forecastRule(id = "forecast_rule_legacy")
    val config = configuration().copy(forecastRules = listOf(migrated))
    val legacyKey = "predicted-low|${nativeAlertScopeKey(config)}"
    val oldState = NativeAlertState(
      lastTriggeredAtMs = mapOf(legacyKey to nowMs - 60_000L),
      snoozedUntilMs = mapOf(legacyKey to nowMs + 60_000L),
    )
    val backgroundCheck = planNativeAlerts(
      configuration(rule()), source, oldState, NativeAlertSample(180, nowMs, null), nowMs, 600,
    )!!
    assertEquals(oldState.lastTriggeredAtMs, backgroundCheck.nextState.lastTriggeredAtMs)
    assertEquals(oldState.snoozedUntilMs, backgroundCheck.nextState.snoozedUntilMs)
    assertNull(planNativeAlerts(config, source, backgroundCheck.nextState, null, nowMs, 600, loopForecast(65.0)))
  }

  private fun loopForecast(vararg predictions: Double, uploadedAtMs: Long = nowMs): WidgetForecastSeries {
    val row = JSONObject()
      .put("mills", uploadedAtMs)
      .put("loop", JSONObject().put("timestamp", nowMs).put(
        "predicted", JSONObject().put("startDate", nowMs).put(
          "values", JSONArray(listOf(100.0) + predictions.toList()),
        ),
      ))
    return parseWidgetLoad(JSONArray().put(row), nowMs).loopForecast!!
  }

  @Test fun `other sources, stale readings and future readings are ignored`() {
    val config = configuration(rule())
    val fresh = NativeAlertSample(60, nowMs - 60_000L, null)
    assertNull(planNativeAlerts(config, "b".repeat(40), NativeAlertState(), fresh, nowMs, 600))
    assertNull(planNativeAlerts(config, null, NativeAlertState(), fresh, nowMs, 600))
    assertNull(planNativeAlerts(config, source, NativeAlertState(), fresh.copy(dateMs = nowMs - 10 * 60_000L - 1), nowMs, 600))
    assertNull(planNativeAlerts(config, source, NativeAlertState(), fresh.copy(dateMs = nowMs + 2 * 60_000L + 1), nowMs, 600))
  }

  @Test fun `a different workspace does not inherit the last evaluated reading`() {
    val config = configuration(rule())
    val sample = NativeAlertSample(60, nowMs - 60_000L, null)
    val otherScope = NativeAlertState(scopeKey = "workspace_beta|$source", lastEvaluatedSampleMs = nowMs)
    assertEquals(1, planNativeAlerts(config, source, otherScope, sample, nowMs, 600)!!.triggered.size)
  }

  @Test fun `configuration parsing accepts the app payload and skips invalid rules`() {
    val raw = JSONObject()
      .put("version", 1)
      .put("workspaceScopeId", "workspace_alpha")
      .put("sourceIdentity", source)
      .put("locale", "he")
      .put("deliveryMode", "alarm")
      .put("predictedLowMinutes", 10)
      .put(
        "rules",
        JSONArray()
          .put(ruleJson("valid"))
          .put(ruleJson("measured_below_ten").put("lowerBoundMgDl", 10))
          .put(ruleJson("reversed").put("lowerBoundMgDl", 200).put("upperBoundMgDl", 100))
          .put(ruleJson("empty-window").put("activeFromMinute", 10).put("activeToMinute", 10))
          .put(ruleJson("bad-trend").put("trend", "sideways"))
          .put(ruleJson("fraction").put("lowerBoundMgDl", 70.5))
          .put(ruleJson("wrong-array").put("predictedLowMinutes", 5))
          .put(ruleJson("wrong-forecast-array").put("forecastMinutes", 15))
          .put(ruleJson("forecast_rule_missing_trigger")),
      )
      .put(
        "forecastRules",
        JSONArray()
          .put(ruleJson("forecast_rule_valid").put("predictedLowMinutes", 5))
          .put(ruleJson("forecast_rule_new_low").put("forecastMinutes", 5).put("lowerBoundMgDl", 11))
          .put(ruleJson("forecast_rule_high").put("forecastMinutes", 15).put("lowerBoundMgDl", 1).put("upperBoundMgDl", 200))
          .put(ruleJson("forecast_rule_range").put("forecastMinutes", 10).put("upperBoundMgDl", 180))
          .put(ruleJson("forecast_rule_wrong_threshold").put("predictedLowMinutes", 5).put("lowerBoundMgDl", 65))
          .put(ruleJson("forecast_rule_wrong_horizon").put("predictedLowMinutes", 20))
          .put(ruleJson("forecast_rule_wrong_legacy_horizon").put("predictedLowMinutes", 15))
          .put(ruleJson("forecast_rule_unsupported_horizon").put("forecastMinutes", 20))
          .put(ruleJson("forecast_rule_impossible_bounds").put("forecastMinutes", 15).put("lowerBoundMgDl", 10))
          .put(ruleJson("forecast_rule_conflicting_horizons").put("forecastMinutes", 15).put("predictedLowMinutes", 5))
          .put(ruleJson("forecast_rule_with_trend").put("forecastMinutes", 15).put("trend", "single-up"))
          .put(ruleJson("forecast_rule_no_horizon"))
          .put(ruleJson("ordinary-rule").put("predictedLowMinutes", 10)),
      )
      .toString()
    val parsed = parseNativeAlertConfiguration(raw)!!
    assertEquals("he", parsed.locale)
    assertEquals(NativeAlertDeliveryMode.ALARM, parsed.deliveryMode)
    val expectedForecasts = if (BuildConfig.SHANI_LOOP_FORECAST_ALERTS_ENABLED) {
      listOf("forecast_rule_valid" to 5, "forecast_rule_new_low" to 5, "forecast_rule_high" to 15, "forecast_rule_range" to 10)
    } else emptyList()
    assertEquals(expectedForecasts, parsed.forecastRules.map { it.rule.id to it.minutes })
    assertEquals(listOf("valid", "measured_below_ten"), parsed.rules.map { it.id })
    assertEquals(1_725_667_100_000L, parsed.rules.first().lastTriggeredAtMs)
    assertTrue(parsed.hasEnabledRules)
  }

  @Test fun `old background configuration evaluates the migrated alert only until the app updates it`() {
    val legacy = JSONObject()
      .put("version", 1)
      .put("workspaceScopeId", "workspace_alpha")
      .put("sourceIdentity", source)
      .put("locale", "he")
      .put("deliveryMode", "alarm")
      .put("predictedLowMinutes", 5)
    val config = parseNativeAlertConfiguration(legacy.toString())!!
    val forecast = loopForecast(65.0)
    val plan = planNativeAlerts(config, source, NativeAlertState(), null, nowMs, 600, forecast)
    if (BuildConfig.SHANI_LOOP_FORECAST_ALERTS_ENABLED) {
      assertTrue(config.hasEnabledRules)
      assertEquals("forecast_rule_legacy", plan!!.forecastTriggers.single().rule.id)
      assertEquals("תחזית סוכר נמוך", plan.forecastTriggers.single().rule.name)
      assertTrue(plan.triggered.isEmpty())
    } else {
      assertEquals(emptyList<NativeForecastAlertRule>(), config.forecastRules)
      assertNull(plan)
    }
    val current = parseNativeAlertConfiguration(legacy.put("forecastRules", JSONArray()).toString())!!
    assertTrue(current.forecastRules.isEmpty())
    val invalid = parseNativeAlertConfiguration(legacy.put("forecastRules", false).toString())!!
    assertTrue(invalid.forecastRules.isEmpty())
  }

  @Test fun `configuration parsing fails closed`() {
    assertNull(parseNativeAlertConfiguration(null))
    assertNull(parseNativeAlertConfiguration("not json"))
    val valid = JSONObject()
      .put("version", 1)
      .put("workspaceScopeId", "workspace_alpha")
      .put("sourceIdentity", source)
      .put("locale", "en")
      .put("deliveryMode", "sound-and-vibrate")
      .put("rules", JSONArray())
    assertNotNull(parseNativeAlertConfiguration(valid.toString()))
    assertNull(parseNativeAlertConfiguration(JSONObject(valid.toString()).put("version", 2).toString()))
    assertNull(parseNativeAlertConfiguration(JSONObject(valid.toString()).put("sourceIdentity", "https://x").toString()))
    assertNull(parseNativeAlertConfiguration(JSONObject(valid.toString()).put("workspaceScopeId", "a b").toString()))
    assertNull(parseNativeAlertConfiguration(JSONObject(valid.toString()).put("deliveryMode", "loud").toString()))
  }

  @Test fun `state survives a round trip`() {
    val state = NativeAlertState("workspace_alpha|$source", nowMs, mapOf("low" to nowMs), mapOf("high" to nowMs + 1), mapOf("low" to 62))
    assertEquals(state, parseNativeAlertState(nativeAlertStateToJson(state)))
    assertEquals(NativeAlertState(), parseNativeAlertState("{broken"))
  }

  private fun ruleJson(id: String): JSONObject = JSONObject()
    .put("id", id)
    .put("name", "Night low")
    .put("enabled", true)
    .put("lowerBoundMgDl", 70)
    .put("upperBoundMgDl", 1000)
    .put("activeFromMinute", 1320)
    .put("activeToMinute", 420)
    .put("trend", "any")
    .put("lastTriggeredAtMs", 1_725_667_100_000L)
}
