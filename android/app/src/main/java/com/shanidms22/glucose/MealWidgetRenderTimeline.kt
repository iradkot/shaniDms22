package com.shanidms22.glucose

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import com.shanidms22.R

/**
 * Shared clock, one lane per food in list order. The filled section is elapsed time,
 * never grams absorbed or a prediction of a glucose or insulin response.
 */
internal fun mealWindowTimeline(
  context: Context,
  view: MealWidgetView,
  entries: List<MealEntry>,
  colors: List<Int>,
): Bitmap {
  // Bound binder payloads even on very large launchers. Use LTR time for both locales.
  val width = (view.widthDp - 20).coerceIn(180, 520) * 2
  val height = ((view.heightDp - 18) / 5).coerceIn(34, 88) * 2
  val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(bitmap)
  val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textSize = (height * .25f).coerceIn(20f, 28f)
  }
  val now = view.nowMs
  val first = minOf(entries.minOf { it.timeMs }, now - 5 * 60_000L)
  val last = maxOf(entries.maxOf { it.endMs }, now + 5 * 60_000L)
  val axis = height - paint.textSize - 6f
  fun x(t: Long) = 8f + (t - first).toFloat() / (last - first) * (width - 16f)
  val cursor = x(now)
  val gap = axis / entries.size
  val thickness = minOf(12f, gap * .38f)
  paint.strokeCap = Paint.Cap.ROUND
  entries.forEachIndexed { i, entry ->
    val y = (i + .5f) * gap
    val start = x(entry.timeMs)
    val end = x(entry.endMs)
    paint.strokeWidth = thickness
    paint.color = colors[i]
    paint.alpha = 40
    canvas.drawLine(start, y, end, y, paint)
    paint.alpha = 255
    if (start < cursor) canvas.drawLine(start, y, minOf(cursor, end), y, paint)
    if (end > cursor) {
      paint.strokeWidth = thickness * .64f
      paint.pathEffect = DashPathEffect(floatArrayOf(thickness * .95f, thickness), 0f)
      canvas.drawLine(maxOf(cursor, start), y, end, y, paint)
      paint.pathEffect = null
    }
    canvas.drawCircle(start, y, thickness * .62f, paint)
  }
  paint.color = Color.rgb(217, 229, 245)
  paint.strokeWidth = 2.5f
  canvas.drawLine(cursor, 2f, cursor, axis - 1, paint)
  val label = context.getString(R.string.meal_widget_as_of, context.mealClock(now))
  val markerWidth = paint.measureText(label)
  val left = (cursor - markerWidth / 2).coerceIn(0f, width - markerWidth)
  val baseline = height - paint.descent()
  canvas.drawText(label, left, baseline, paint)
  paint.color = Color.rgb(173, 190, 209)
  val from = context.mealClock(first)
  val until = context.mealClock(last)
  if (paint.measureText(from) + 12 < left) canvas.drawText(from, 0f, baseline, paint)
  if (width - paint.measureText(until) - 12 > left + markerWidth) {
    canvas.drawText(until, width - paint.measureText(until), baseline, paint)
  }
  return bitmap
}
