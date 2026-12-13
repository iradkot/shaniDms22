package com.shanidms22.glucose

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import com.shanidms22.R
import java.text.SimpleDateFormat
import java.util.Date
import kotlin.math.roundToInt

private val mint = Color.rgb(101, 222, 192)
private val amber = Color.rgb(255, 194, 105)
private val rose = Color.rgb(255, 131, 150)
private val violet = Color.rgb(193, 178, 255)
private val muted = Color.rgb(183, 199, 215)
private val ink = Color.rgb(19, 34, 51)

/** A cropped history layer lets Android zoom around the CGM dot without scaling any text. */
internal data class GraphLayers(val labels: Bitmap, val history: GraphHistoryLayer? = null)
internal data class GraphHistoryLayer(val bitmap: Bitmap, val endFraction: Float)

/** Launcher reports dp. Draw at device resolution with one shared scale and bound the binder payload. */
internal fun drawWidgetGraph(
  context: Context, data: WidgetGraphData, window: WidgetGraphWindow?, hours: Int,
  widthDp: Int, heightDp: Int, clock: SimpleDateFormat,
): GraphLayers {
  val w = widthDp.toFloat()
  val h = heightDp * .75f
  val scale = minOf(context.resources.displayMetrics.density, 1080f / w, 720f / h)
  val bitmap = Bitmap.createBitmap((w * scale).roundToInt().coerceAtLeast(1),
    (h * scale).roundToInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
  val canvas = Canvas(bitmap)
  canvas.scale(scale, scale)
  val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  val size = minOf(w / 30f, h / 10f).coerceIn(8.5f, 14f)
  fun label(text: String, x: Float, center: Float, align: Paint.Align, color: Int = muted) {
    paint.textSize = size
    paint.textAlign = align
    paint.color = color
    canvas.drawText(text, x, center - (paint.ascent() + paint.descent()) / 2f, paint)
  }
  fun rule(x1: Float, y1: Float, x2: Float, y2: Float, color: Int) {
    paint.color = color
    paint.strokeWidth = .65f
    canvas.drawLine(x1, y1, x2, y2, paint)
  }
  rule(w * .035f, h - .6f, w * .96f, h - .6f, 0x30C0DBF2)
  if (window == null) {
    label(context.getString(R.string.summary_waiting), w / 2, h * .57f, Paint.Align.CENTER)
    return GraphLayers(bitmap)
  }

  val current = window.current
  val forecasts = window.loop?.let { listOf(it.first, it.second) }.orEmpty()
  val domain = window.observations.map { it.sgv } + forecasts.map { it.sgv } + listOf(data.low, data.high)
  val min = domain.min().toFloat()
  val max = domain.max().toFloat()
  val spread = (max - min).coerceAtLeast(60f)
  val top = h * .383f
  val bottom = h * .789f
  val left = maxOf(w * .08f, size * 2.25f)
  val right = w - maxOf(w * .044f, 7f)
  fun x(ts: Long) = left + window.fraction(ts) * (right - left)
  fun y(value: Int) = bottom - (value - min + (spread - max + min) / 2) / spread * (bottom - top)
  fun color(value: Int) = when {
    value < data.low -> rose
    value > data.high -> amber
    else -> mint
  }
  val latestX = x(current.ts)
  val latestY = y(current.sgv)
  val lowY = y(data.low)
  val highY = y(data.high)
  paint.color = 0x1765DEC0
  canvas.drawRect(left, highY, right, lowY, paint)
  if (forecasts.isNotEmpty()) {
    paint.color = 0x1BC1B2FF
    canvas.drawRect(latestX, top - 3f, right, bottom + 3f, paint)
    rule(latestX, top - 3f, latestX, bottom + 3f, 0x68C1B2FF)
  }
  val highLabel = minOf(highY, bottom - size * 1.12f)
  for (threshold in listOf(data.low, data.high)) {
    val lineY = y(threshold)
    rule(left, lineY, right, lineY, 0x5065DEC0)
    val center = if (threshold == data.low) maxOf(lowY, highLabel + size * 1.12f) else highLabel
    label(threshold.toString(), left - 3f, center, Paint.Align.RIGHT)
  }

  val tick = h * .9f
  label("−${hours}h", left, tick, Paint.Align.LEFT)
  val divisions = if (hours == 3 && latestX - left >= 17 * size) 3 else 2
  for (i in 1 until divisions) {
    val marker = latestX - (latestX - left) * i / divisions
    rule(marker, top - 3f, marker, bottom + 3f, 0x20BDD3E9)
    val minutes = hours * 60 * i / divisions
    if (latestX - left >= 11 * size) {
      val offset = if (minutes % 60 == 0) "−${minutes / 60}h" else "−${minutes}m"
      label(offset, marker, tick, Paint.Align.CENTER)
    }
  }
  // The launcher can retain a bitmap between syncs. Keep offsets anchored to the CGM clock.
  label(clock.format(Date(current.ts)), latestX, tick, Paint.Align.RIGHT, Color.rgb(231, 241, 255))
  if (forecasts.isNotEmpty()) {
    val targetTime = clock.format(Date(window.end))
    if (right - latestX > paint.measureText(targetTime) + 4f) {
      label(targetTime, right, tick, Paint.Align.RIGHT, violet)
    }
  }

  val step = (right - left) * WIDGET_FORECAST_STEP_MS / (window.end - window.start)
  val radius = minOf(size * .26f, step * .33f)
  val currentRadius = minOf(size * .41f, step * .45f)
  fun circle(cx: Float, cy: Float, r: Float, fill: Int) {
    paint.color = fill
    canvas.drawCircle(cx, cy, r, paint)
  }

  // Keep the same two layers on subsequent syncs so the final animation frame
  // matches the static plot exactly. Crop the trace to the measured interval.
  // Match glucose_graph_widget.xml's layout weights so the trace and labels
  // scale together even if actual host dimensions differ from widget options.
  val traceLeft = latestX * .075f
  val upper = h * .33f
  val lower = h * .84f
  val layer = Bitmap.createBitmap(((latestX - traceLeft) * scale).roundToInt().coerceAtLeast(1),
    ((lower - upper) * scale).roundToInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
  val history = Canvas(layer).apply {
    scale(scale, scale)
    translate(-traceLeft, -upper)
  }
  if (!data.pointsOnly) {
    val path = Path()
    var firstX = left
    val area = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      shader = LinearGradient(0f, top, 0f, bottom + 4f, 0x3865DEC0, 0x0065DEC0, Shader.TileMode.CLAMP)
    }
    val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = size * .16f
      strokeJoin = Paint.Join.ROUND
      val edge1 = ((highY - top) / (bottom - top)).coerceIn(0f, 1f)
      val edge2 = ((lowY - top) / (bottom - top)).coerceIn(edge1, 1f)
      shader = LinearGradient(0f, top, 0f, bottom, intArrayOf(amber, mint, mint, rose),
        floatArrayOf(edge1, edge1, edge2, edge2), Shader.TileMode.CLAMP)
    }
    window.observations.forEachIndexed { i, point ->
      val px = x(point.ts)
      val py = y(point.sgv)
      if (i == 0 || !window.connects(window.observations[i - 1], point)) {
        firstX = px
        path.moveTo(px, py)
      }
      path.lineTo(px, py)
      val next = window.observations.getOrNull(i + 1)
      if (next == null || !window.connects(point, next)) {
        history.drawPath(path, line)
        path.lineTo(px, bottom + 4f)
        path.lineTo(firstX, bottom + 4f)
        path.close()
        history.drawPath(path, area)
        path.rewind()
      }
    }
  }

  window.observations.zipWithNext { point, next ->
    val pointRadius = minOf(radius, (x(next.ts) - x(point.ts)) * .36f).coerceAtLeast(.6f)
    paint.color = ink
    history.drawCircle(x(point.ts), y(point.sgv), pointRadius * 1.12f, paint)
    paint.color = color(point.sgv)
    history.drawCircle(x(point.ts), y(point.sgv), pointRadius * .87f, paint)
  }
  if (forecasts.isNotEmpty()) {
    val dash = minOf(size * .34f, step * .21f)
    val prediction = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = violet
      strokeWidth = size * .15f
      style = Paint.Style.STROKE
      pathEffect = DashPathEffect(floatArrayOf(dash, dash), 0f)
    }
    val path = Path().apply {
      moveTo(latestX, latestY)
      forecasts.forEach { lineTo(x(it.ts), y(it.sgv)) }
    }
    canvas.drawPath(path, prediction)
    forecasts.forEach {
      circle(x(it.ts), y(it.sgv), radius * 1.13f, violet)
      circle(x(it.ts), y(it.sgv), radius * .64f, ink)
    }
  }

  val badge = if (window.fresh) color(current.sgv) else muted
  circle(latestX, latestY, minOf(currentRadius * 1.9f, step * .78f), Color.argb(48, Color.red(badge), Color.green(badge), Color.blue(badge)))
  circle(latestX, latestY, currentRadius * 1.15f, Color.WHITE)
  circle(latestX, latestY, currentRadius * .85f, badge)
  val arrow = if (window.fresh) GlucoseDirection.fromSymbol(data.trend)?.symbol.orEmpty() else ""
  val value = "${current.sgv} $arrow".trimEnd()
  paint.typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
  paint.textSize = minOf(w * .068f, h * .2f, 32f)
  val padding = size * .64f
  val measured = paint.measureText(value)
  if (measured + 2 * padding > w * .255f) paint.textSize *= (w * .255f - 2 * padding) / measured
  val badgeWidth = paint.measureText(value) + 2 * padding
  val start = minOf(latestX - badgeWidth * .78f, w * .976f - badgeWidth)
  val rect = RectF(start, h * .054f, start + badgeWidth, minOf(h * .304f, h * .054f + paint.textSize * 1.25f))
  val tip = minOf(h * .04f, 6f)
  paint.color = badge
  canvas.drawRoundRect(rect, tip * 1.8f, tip * 1.8f, paint)
  val pointer = Path().apply {
    moveTo(latestX - tip, rect.bottom - 1f)
    lineTo(latestX, rect.bottom + tip)
    lineTo(latestX + tip, rect.bottom - 1f)
    close()
  }
  canvas.drawPath(pointer, paint)
  paint.color = ink
  paint.textAlign = Paint.Align.CENTER
  canvas.drawText(value, rect.centerX(), rect.centerY() - (paint.ascent() + paint.descent()) / 2, paint)
  return GraphLayers(bitmap, GraphHistoryLayer(layer, latestX / w))
}
