package com.shanidms22.glucose

import java.util.Calendar

// Phone keyboards may use a decimal comma even when the app language is English.
internal fun parseMealAmount(input: CharSequence): Double? {
  val text = input.toString().trim().replace(',', '.')
  if (!Regex("[0-9]+([.][0-9])?").matches(text)) return null
  return text.toDoubleOrNull()?.takeIf(::validMealGrams)
}

/** Do not silently roll a skipped local time forward, e.g. across a DST change. */
internal fun changedMealTime(previousMs: Long, change: Calendar.() -> Unit): Long? =
  runCatching {
    Calendar.getInstance().apply {
      timeInMillis = previousMs
      isLenient = false
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      change()
    }.timeInMillis
  }.getOrNull()

/** Observed endpoints only. A missing baseline or an old final reading is not a flat response. */
internal fun measuredMealChange(
  history: List<WidgetEntryPoint>,
  fromMs: Long,
  toMs: Long,
): Pair<WidgetEntryPoint, WidgetEntryPoint>? {
  fun nearestBefore(target: Long) =
    history.filter { it.sgv in 20..600 && it.ts in (target - CGM_SAMPLE_MS)..target }.maxByOrNull { it.ts }
  val before = nearestBefore(fromMs) ?: return null
  val after = nearestBefore(toMs)?.takeIf { it.ts > fromMs } ?: return null
  return before to after
}
