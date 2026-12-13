package com.shanidms22.glucose

import android.app.PendingIntent
import android.content.Context
import android.graphics.Color
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.shanidms22.R
import java.text.SimpleDateFormat
import java.util.Date

internal object MealWidgetRenderer {
  fun render(context: Context, view: MealWidgetView, action: (MealCommand) -> PendingIntent): RemoteViews =
    MealPanel(context, view, action).render()
}

private class MealPanel(
  val context: Context,
  val view: MealWidgetView,
  val action: (MealCommand) -> PendingIntent,
) {
  private val narrow = view.widthDp < 300
  private val compact = view.heightDp < 185 || view.widthDp < 232
  private val journal = view.page == MealPage.JOURNAL && !compact
  private val fontScale = context.resources.configuration.fontScale.coerceIn(1f, 1.1f)
  private val minimum = if (compact) 9f else 10f
  private val type = minOf(15f * fontScale, view.widthDp / 22f, (view.heightDp - 18) / 16.5f).coerceAtLeast(minimum)
  private val caption = (type * .83f).coerceAtLeast(minimum)
  private val text = context.resources
  private val muted = Color.rgb(184, 201, 218)
  private val amber = Color.rgb(255, 208, 133)
  private val mint = Color.rgb(113, 225, 204)
  private val white = Color.rgb(243, 248, 255)
  private val warning = Color.rgb(255, 159, 174)

  fun render(): RemoteViews {
    if (!view.connected) return layout(R.layout.meal_widget_connect).apply { click(R.id.meal_connect, MealCommand.OPEN_APP) }
    val selected = view.selected
    if (view.page == MealPage.SPEED && selected in listOf(MealKind.SMALL, MealKind.MEDIUM, MealKind.LARGE)) {
      return speed(requireNotNull(selected))
    }
    return layout(R.layout.meal_widget).apply {
      click(R.id.meal_widget_root, MealCommand.OPEN_APP)
      header()
      events()
      dock()
    }
  }

  private fun layout(id: Int) = RemoteViews(context.packageName, id)
  private fun RemoteViews.click(id: Int, command: MealCommand) = setOnClickPendingIntent(id, action(command))
  private fun RemoteViews.show(id: Int, visible: Boolean) = setViewVisibility(id, if (visible) View.VISIBLE else View.GONE)
  private fun RemoteViews.size(id: Int, dp: Float) = setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, dp)
  private fun name(kind: MealKind, grams: Double): String = context.getString(
    R.string.meal_widget_meal_title, context.mealKindLabel(kind), context.mealAmount(grams),
  )

  private fun RemoteViews.header() {
    val undo = view.undo
    val title = if (undo == null) context.getString(R.string.meal_widget_title)
      else context.getString(R.string.meal_widget_undo, context.mealKindLabel(undo.kind))
    val sync = context.getString(if (view.syncEnabled) R.string.meal_widget_sync else R.string.meal_widget_local)
    setTextViewText(R.id.meal_title, if (compact) "$title · $sync" else title)
    setTextColor(R.id.meal_title, if (undo != null) amber else white)
    size(R.id.meal_title, if (compact) caption else if (narrow) type else type * 1.12f)
    show(R.id.meal_sync, !compact)
    setTextViewText(R.id.meal_sync, sync)
    size(R.id.meal_sync, caption)
    click(R.id.meal_header, if (undo != null) MealCommand.UNDO else MealCommand.OPEN_APP)
    click(R.id.meal_settings, MealCommand.SETTINGS)
    for ((id, command) in listOf(R.id.meal_graph to MealCommand.GRAPH, R.id.meal_journal to MealCommand.JOURNAL)) {
      val selected = (command == MealCommand.JOURNAL) == journal
      show(id, !compact)
      if (!compact) {
        click(id, command)
        size(id, caption)
        setTextColor(id, if (selected) white else muted)
        setInt(id, "setBackgroundResource", if (selected) R.drawable.meal_widget_tile else android.R.color.transparent)
      }
    }
  }

  private fun RemoteViews.events() {
    val entries = view.entries.take(if (compact) 1 else if (journal) 3 else 2)
    val check = view.checkAtMs?.let { context.getString(R.string.meal_widget_check, context.mealClock(it)) }.orEmpty()
    show(R.id.meal_legend, !journal && (entries.isNotEmpty() || check.isNotEmpty()))
    show(R.id.meal_pager, journal)
    if (journal) {
      for ((id, command, available) in listOf(
        Triple(R.id.meal_newer, MealCommand.NEWER, view.hasNewer),
        Triple(R.id.meal_older, MealCommand.OLDER, view.hasOlder),
      )) {
        size(id, caption)
        setViewVisibility(id, if (available) View.VISIBLE else View.INVISIBLE)
        if (available) click(id, command)
      }
      setTextViewText(R.id.meal_log_check, check.ifEmpty { context.getString(R.string.meal_widget_windows) })
      size(R.id.meal_log_check, caption)
    } else {
      setTextViewText(R.id.meal_check, check)
      size(R.id.meal_check, caption)
      size(R.id.meal_windows, caption)
      show(R.id.meal_windows, !compact || check.isEmpty())
    }
    show(R.id.meal_empty, entries.isEmpty())
    show(R.id.meal_empty_prompt, !compact)
    show(R.id.meal_rows, entries.isNotEmpty())
    removeAllViews(R.id.meal_rows)
    val commands = listOf(MealCommand.FIRST, MealCommand.SECOND, MealCommand.THIRD)
    val colors = entries.mapIndexed { index, e ->
      val sameType = index > 0 && (e.kind == MealKind.JUICE) == (entries.first().kind == MealKind.JUICE)
      if (e.kind == MealKind.JUICE) {
        if (sameType) Color.rgb(255, 162, 138) else amber
      } else if (sameType) Color.rgb(144, 207, 255) else mint
    }
    entries.forEachIndexed { i, entry ->
      addView(R.id.meal_rows, row(entry, commands[i], colors[i]))
    }
    // A previous entry may be days old. Keep its details without compressing a new
    // 30-minute window into a dot on a multi-day axis.
    val lanes = entries.indices.filter { !journal && !compact && entries[it].endMs >= view.nowMs - 60 * 60_000L }
    show(R.id.meal_plot, lanes.isNotEmpty())
    if (lanes.isNotEmpty()) {
      val plotted = lanes.map { entries[it] }
      setImageViewBitmap(R.id.meal_plot, mealWindowTimeline(context, view, plotted, lanes.map { colors[it] }))
      setContentDescription(R.id.meal_plot, plotted.joinToString(". ") {
        context.getString(R.string.meal_widget_timeline, context.mealKindLabel(it.kind),
          context.mealClock(it.timeMs), context.mealClock(it.endMs))
      })
    } else {
      setImageViewBitmap(R.id.meal_plot, null)
      setContentDescription(R.id.meal_plot, null)
    }
  }

  private fun row(entry: MealEntry, command: MealCommand, color: Int) = layout(R.layout.meal_widget_entry).apply {
    val state = context.mealStateLabel(entry.state)
    val sameDay = widgetStartOfDayMs(entry.timeMs) == widgetStartOfDayMs(view.nowMs)
    val time = if (sameDay) context.mealClock(entry.timeMs)
      else SimpleDateFormat("dd/MM HH:mm", text.configuration.locales[0]).format(Date(entry.timeMs))
    val label = name(entry.kind, entry.grams)
    val end = context.getString(R.string.meal_widget_estimate, context.mealClock(entry.endMs))
    val absorption = context.mealSpeedLabel(entry.speed)
    val statusColor = when (entry.state) {
      MealState.UNCONFIRMED, MealState.DENIED, MealState.REJECTED -> warning
      MealState.QUEUED, MealState.SENDING -> amber
      else -> muted
    }
    setTextViewText(R.id.meal_icon, entry.emoji)
    setTextViewText(R.id.meal_entry_name, label)
    setTextColor(R.id.meal_entry_name, color)
    setTextViewText(R.id.meal_entry_time, if (sameDay && !compact) "$time · $absorption" else time)
    setTextViewText(R.id.meal_entry_end, end)
    setTextViewText(R.id.meal_entry_state, state)
    setTextColor(R.id.meal_entry_state, statusColor)
    setTextViewText(R.id.meal_entry_arrow, if (text.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL) "‹" else "›")
    show(R.id.meal_entry_arrow, !compact)
    show(R.id.meal_icon, !compact)
    size(R.id.meal_icon, type * 1.38f)
    val rowScale = if (journal) .9f else 1f
    size(R.id.meal_entry_arrow, type * 1.2f)
    size(R.id.meal_entry_name, type * rowScale)
    size(R.id.meal_entry_time, caption * rowScale)
    size(R.id.meal_entry_end, caption * rowScale)
    size(R.id.meal_entry_state, caption * rowScale)
    setContentDescription(R.id.meal_entry, "$label. $time. $absorption. $end. $state")
    click(R.id.meal_entry, command)
  }

  private fun RemoteViews.dock() {
    fun preset(id: Int, kind: MealKind, command: MealCommand) {
      val juice = kind == MealKind.JUICE
      val label = if (narrow && kind == MealKind.MEDIUM) context.getString(R.string.meal_widget_mid)
        else context.mealKindLabel(kind)
      val amount = if (kind == MealKind.CUSTOM) context.getString(R.string.meal_widget_exact)
        else context.mealAmount(view.presets.grams(kind))
      setTextViewText(id, lines(label, amount, if (juice) Color.rgb(89, 56, 17) else muted))
      setContentDescription(id, if (juice) context.getString(R.string.meal_widget_tap_juice, amount)
        else "${context.mealKindLabel(kind)} · $amount")
      size(id, minOf(type, (view.widthDp - 40) / 19f))
      click(id, command)
    }
    preset(R.id.meal_juice, MealKind.JUICE, MealCommand.JUICE)
    preset(R.id.meal_small, MealKind.SMALL, MealCommand.SMALL)
    preset(R.id.meal_medium, MealKind.MEDIUM, MealCommand.MEDIUM)
    preset(R.id.meal_large, MealKind.LARGE, MealCommand.LARGE)
    preset(R.id.meal_custom, MealKind.CUSTOM, MealCommand.CUSTOM)
  }

  private fun lines(heading: String, subtitle: String, color: Int) = SpannableString("$heading\n$subtitle").apply {
    setSpan(ForegroundColorSpan(color), heading.length + 1, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    setSpan(RelativeSizeSpan(.9f), heading.length + 1, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
  }

  private fun speed(kind: MealKind) = layout(R.layout.meal_widget_speed).apply {
    setTextViewText(R.id.meal_selected, name(kind, view.presets.grams(kind)))
    size(R.id.meal_selected, type * 1.12f)
    size(R.id.meal_adjust, type)
    size(R.id.meal_speed_prompt, type)
    size(R.id.meal_cancel, type)
    show(R.id.meal_speed_prompt, !compact)
    click(R.id.meal_cancel, MealCommand.CANCEL)
    click(R.id.meal_adjust, MealCommand.CUSTOM)
    fun choice(id: Int, speed: MealSpeed, command: MealCommand) {
      val minutes = speed.minutes
      val duration = if (minutes < 60) context.getString(R.string.meal_widget_speed_minutes, minutes)
        else context.getString(R.string.meal_widget_speed_hours, minutes / 60)
      val emoji = speed.emoji
      val description = context.mealSpeedLabel(speed)
      val choice = lines("$emoji\n$description", duration, muted)
      choice.setSpan(RelativeSizeSpan(if (compact) 1.1f else 1.65f), 0, emoji.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      setTextViewText(id, choice)
      size(id, type)
      setContentDescription(id, "$description · $duration")
      click(id, command)
    }
    choice(R.id.meal_fast, MealSpeed.FAST, MealCommand.FAST)
    choice(R.id.meal_normal, MealSpeed.MEDIUM, MealCommand.NORMAL)
    choice(R.id.meal_slow, MealSpeed.SLOW, MealCommand.SLOW)
  }
}
