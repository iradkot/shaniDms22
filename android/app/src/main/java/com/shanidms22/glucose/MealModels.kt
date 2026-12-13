package com.shanidms22.glucose

import java.math.BigDecimal
import kotlin.math.roundToInt

internal enum class MealKind { JUICE, SMALL, MEDIUM, LARGE, CUSTOM }
internal enum class MealSpeed(val minutes: Int) { FAST(30), MEDIUM(180), SLOW(300) }
internal enum class MealState { LOCAL, QUEUED, SENDING, SYNCED, DENIED, REJECTED, UNCONFIRMED }

internal fun validMealGrams(value: Double): Boolean =
  value in 0.1..999.9 && (value * 10).roundToInt() / 10.0 == value

internal fun mealGrams(value: Double): String = BigDecimal.valueOf(value).stripTrailingZeros().toPlainString()

internal data class MealPresets(
  val juice: Double = 10.0,
  val small: Double = 20.0,
  val medium: Double = 40.0,
  val large: Double = 60.0,
) {
  fun grams(kind: MealKind) = when (kind) {
    MealKind.JUICE -> juice
    MealKind.SMALL -> small
    MealKind.MEDIUM -> medium
    MealKind.LARGE -> large
    MealKind.CUSTOM -> error("Manual entries have no preset")
  }

  fun valid() = listOf(juice, small, medium, large).all(::validMealGrams) && small < medium && medium < large
}

internal data class MealEntry(
  val id: String,
  val timeMs: Long,
  val grams: Double,
  val kind: MealKind,
  val speed: MealSpeed,
  val state: MealState = MealState.LOCAL,
  val sendAfterMs: Long = 0,
) {
  val endMs get() = timeMs + speed.minutes * 60_000L
  val editable get() = state == MealState.LOCAL || state == MealState.QUEUED ||
    state == MealState.DENIED || state == MealState.REJECTED
  val retryable get() = state == MealState.LOCAL || state == MealState.DENIED ||
    state == MealState.REJECTED || state == MealState.UNCONFIRMED
  val pending get() = state == MealState.QUEUED || state == MealState.SENDING
}

internal enum class MealPage { GRAPH, JOURNAL, SPEED }
internal enum class MealCommand {
  GRAPH, JOURNAL, NEWER, OLDER, SETTINGS, JUICE, SMALL, MEDIUM, LARGE, CUSTOM,
  FAST, NORMAL, SLOW, CANCEL, UNDO, FIRST, SECOND, THIRD, OPEN_APP
}

internal data class MealWidgetView(
  val widthDp: Int,
  val heightDp: Int,
  val nowMs: Long,
  val page: MealPage,
  val selected: MealKind?,
  val entries: List<MealEntry>,
  val hasOlder: Boolean,
  val hasNewer: Boolean,
  val presets: MealPresets,
  val connected: Boolean,
  val syncEnabled: Boolean,
  val undo: MealEntry?,
  val checkAtMs: Long?,
)

internal data class MealSession(
  val scope: String,
  val host: String,
  val command: MealCommand,
  val entry: MealEntry?,
  val presets: MealPresets,
  val syncEnabled: Boolean,
  val history: List<WidgetEntryPoint>,
  val entries: List<MealEntry>,
  val selected: MealKind? = null,
  val comparison: MealComparison? = null,
  val selectedSpeed: MealSpeed? = null,
  val widgetId: Int = 0,
)
