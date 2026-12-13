package com.shanidms22.glucose

import android.content.Context
import com.shanidms22.R
import java.text.SimpleDateFormat
import java.util.Date

/** Shared language and units for launcher shortcuts and the in-app editor. */
internal fun Context.mealKindLabel(kind: MealKind): String = getString(when (kind) {
  MealKind.JUICE -> R.string.meal_widget_juice
  MealKind.SMALL -> R.string.meal_widget_small
  MealKind.MEDIUM -> R.string.meal_widget_medium
  MealKind.LARGE -> R.string.meal_widget_large
  MealKind.CUSTOM -> R.string.meal_widget_custom
})

internal fun Context.mealSpeedLabel(speed: MealSpeed): String = getString(when (speed) {
  MealSpeed.FAST -> R.string.meal_widget_fast
  MealSpeed.MEDIUM -> R.string.meal_widget_medium
  MealSpeed.SLOW -> R.string.meal_widget_slow
})

internal val MealSpeed.emoji: String get() = when (this) {
  MealSpeed.FAST -> "🍭"
  MealSpeed.MEDIUM -> "🌮"
  MealSpeed.SLOW -> "🍕"
}

internal val MealEntry.emoji: String get() = if (kind == MealKind.JUICE) "🧃" else speed.emoji

internal fun Context.mealStateLabel(state: MealState): String = getString(when (state) {
  MealState.LOCAL -> R.string.meal_widget_local
  MealState.QUEUED -> R.string.meal_widget_queued
  MealState.SENDING -> R.string.meal_widget_sending
  MealState.SYNCED -> R.string.meal_widget_synced
  MealState.DENIED -> R.string.meal_widget_denied
  MealState.REJECTED -> R.string.meal_widget_rejected
  MealState.UNCONFIRMED -> R.string.meal_widget_unconfirmed
})

internal fun Context.mealAmount(grams: Double): String =
  getString(R.string.meal_widget_amount, mealGrams(grams))

internal fun Context.mealClock(timeMs: Long): String =
  SimpleDateFormat("HH:mm", resources.configuration.locales[0]).format(Date(timeMs))
