package com.shanidms22.glucose

import android.graphics.Color
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.widget.RemoteViews
import com.shanidms22.R

/** Keep the amount on a separate line, even with RTL labels and an LTR dose. */
internal fun widgetDoseText(title: String, amount: String, share: String?): SpannableString {
  val caption = if (share == null) title else "$title · $share"
  return SpannableString("$caption\n$amount").apply {
    setSpan(RelativeSizeSpan(.68f), 0, caption.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    setSpan(ForegroundColorSpan(Color.rgb(185, 201, 221)), 0, caption.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
  }
}

/** Size both columns and the comparison for the launcher's actual available space. */
internal fun RemoteViews.sizeInsulinDetail(width: Int, height: Int, fontScale: Float, hasBars: Boolean) {
  val scale = fontScale.coerceAtLeast(1f)
  val body = minOf(width.toFloat(), (height - 57) * 1.6f, 420f)
  fun size(id: Int, dp: Float) = setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, dp / scale)
  size(R.id.summary_insulin_total, body * .091f)
  size(R.id.summary_insulin_title, body * .042f)
  size(R.id.summary_insulin_window, body * .036f)
  val dose = minOf(body * .053f, (height - 57) * .077f)
  size(R.id.summary_basal, dose)
  size(R.id.summary_bolus, dose)
  size(R.id.summary_insulin_coverage, body * .035f)
  size(R.id.summary_comparison_title, body * .038f)
  size(R.id.summary_comparison_delta, body * .048f)
  size(R.id.summary_comparison_hint, body * if (hasBars) .034f else .039f)
  for (id in intArrayOf(R.id.summary_today_label, R.id.summary_baseline_label,
    R.id.summary_today_value, R.id.summary_baseline_value)) size(id, body * .035f)
}
