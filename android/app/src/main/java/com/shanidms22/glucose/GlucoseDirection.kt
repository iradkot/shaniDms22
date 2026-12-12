package com.shanidms22.glucose

/** Nightscout uses names, the live surface uses compact arrows, and alert
 * notifications use repeated arrows for rapid changes. Flat cannot trigger
 * a directional rule. Unknowns retain each surface's existing fallback. */
internal enum class GlucoseDirection(
  val wire: String,
  val symbol: String,
  val alertTrend: String?,
  val notificationSymbol: String = symbol,
) {
  DOUBLE_DOWN("DoubleDown", "⇊", "double-down", "↓↓"),
  DOWN("SingleDown", "↓", "single-down"),
  SLIGHT_DOWN("FortyFiveDown", "↘", "forty-five-down"),
  FLAT("Flat", "→", null),
  SLIGHT_UP("FortyFiveUp", "↗", "forty-five-up"),
  UP("SingleUp", "↑", "single-up"),
  DOUBLE_UP("DoubleUp", "⇈", "double-up", "↑↑");

  companion object {
    fun fromWire(direction: String?) = entries.firstOrNull { it.wire == direction }
    fun fromSymbol(symbol: String?) = entries.firstOrNull { it.symbol == symbol }
  }
}

internal val NATIVE_ALERT_RULE_TRENDS = setOf("any") + GlucoseDirection.entries.mapNotNull { it.alertTrend }

internal fun nativeAlertObservationTrend(direction: String?): String? =
  GlucoseDirection.fromWire(direction)?.alertTrend

internal fun nativeAlertDirectionFromSymbol(symbol: String?): String? =
  GlucoseDirection.fromSymbol(symbol?.trim())?.wire

internal fun notificationDirectionSymbol(direction: String?): String =
  GlucoseDirection.fromWire(direction)?.notificationSymbol ?: direction?.takeIf { it.isNotEmpty() } ?: "—"
