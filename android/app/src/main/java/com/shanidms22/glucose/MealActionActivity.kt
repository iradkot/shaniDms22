package com.shanidms22.glucose

import android.app.Activity
import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.os.Bundle
import android.view.WindowManager
import android.widget.Toast
import com.shanidms22.R
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date

/** Entry points are explicit, immutable widget intents. The source is rechecked before every mutation. */
class MealActionActivity : Activity() {
  private lateinit var session: MealSession
  private var busy = false

  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(android.R.style.Theme_Material_NoActionBar)
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }

  override fun onResume() {
    super.onResume()
    if (isFinishing) return
    val active = runCatching { MealActions.session(this, intent) }.getOrNull() ?: return stale()
    if (!::session.isInitialized) {
      session = active
      when (active.command) {
        MealCommand.SETTINGS -> settings()
        MealCommand.CUSTOM -> entryForm(null)
        MealCommand.JUICE -> confirmJuice()
        MealCommand.FIRST, MealCommand.SECOND, MealCommand.THIRD -> active.entry?.let(::details) ?: stale()
        else -> stale()
      }
    } else if (active.scope != session.scope || active.entry?.id != session.entry?.id ||
      active.presets != session.presets || active.syncEnabled != session.syncEnabled) {
      stale()
    } else if (active.entry != session.entry && active.entry != null) {
      session = active
      details(active.entry)
    }
  }

  private fun stale() {
    Toast.makeText(this, R.string.meal_activity_stale, Toast.LENGTH_LONG).show()
    finish()
  }

  private fun submit(action: () -> Boolean) {
    if (busy || isFinishing) return
    busy = true
    if (action()) finish() else stale()
  }

  private fun date(ms: Long) =
    SimpleDateFormat("dd/MM/yyyy", resources.configuration.locales[0]).format(Date(ms))

  private fun timeAndDate(ms: Long) = date(ms) + " · " + mealClock(ms)

  private fun settings() = with(MealActivityUi(this, getString(R.string.meal_widget_settings))) {
    label(getString(R.string.meal_activity_presets), ink, 17f, true)
    val kinds = listOf(MealKind.JUICE, MealKind.SMALL, MealKind.MEDIUM, MealKind.LARGE)
    val fields = kinds.chunked(2).flatMap { pair ->
      val line = row()
      pair.map { amount(line, mealKindLabel(it), mealGrams(session.presets.grams(it))) }
    }
    val sync = syncSwitch(session.syncEnabled)
    label(session.host, mint, 16f)
    label(getString(R.string.meal_activity_write_explanation))
    label(getString(R.string.meal_activity_precaution), amber)
    label(getString(R.string.meal_activity_retention), muted, 14f)
    button(getString(R.string.meal_activity_apply), primary = true) {
      val values = fields.map { field ->
        parseMealAmount(field.text) ?: run {
          field.error = getString(R.string.meal_activity_amount_invalid)
          field.requestFocus()
          return@button
        }
      }
      val presets = MealPresets(values[0], values[1], values[2], values[3])
      if (!presets.valid()) {
        fields[2].error = getString(R.string.meal_activity_order_invalid)
        fields[2].requestFocus()
        return@button
      }
      submit { MealActions.configure(this@MealActionActivity, session, presets, sync.isChecked) }
    }
    button(getString(android.R.string.cancel)) { finish() }
  }

  private fun confirmJuice() = with(MealActivityUi(this, getString(R.string.meal_activity_another_juice))) {
    label(getString(R.string.meal_activity_repeat, mealAmount(session.presets.juice)), amber, 17f)
    label(destination(null))
    button(getString(R.string.meal_activity_add_juice), primary = true) {
      submit {
        MealActions.save(this@MealActionActivity, session, System.currentTimeMillis(), session.presets.juice, MealSpeed.FAST)
      }
    }
    button(getString(android.R.string.cancel)) { finish() }
  }

  private fun destination(entry: MealEntry?): String =
    if (session.syncEnabled && (entry == null || entry.state == MealState.QUEUED))
      getString(R.string.meal_activity_to_host, session.host)
    else getString(R.string.meal_activity_local)

  private fun entryForm(entry: MealEntry?) {
    val title = if (entry == null) R.string.meal_activity_add else R.string.meal_activity_edit
    val ui = MealActivityUi(this, getString(title))
    val preset = session.selected?.takeIf { it != MealKind.CUSTOM }
    val initial = entry?.grams ?: preset?.let { session.presets.grams(it) }
    if (entry == null && session.selectedSpeed != null) {
      ui.label(getString(R.string.meal_activity_repeat_meal), ui.amber)
    }
    val grams = ui.amount(ui.row(), getString(R.string.meal_activity_amount), initial?.let(::mealGrams).orEmpty())
    var at = entry?.timeMs ?: System.currentTimeMillis()
    fun calendar() = Calendar.getInstance().apply { timeInMillis = at }
    val whenRow = ui.row()
    fun updateTime(value: Long?, onSuccess: () -> Unit) {
      if (value == null) Toast.makeText(this, R.string.meal_activity_bad_time, Toast.LENGTH_LONG).show()
      else {
        at = value
        onSuccess()
      }
    }
    ui.button(date(at), whenRow) { field ->
      val selected = calendar()
      val now = System.currentTimeMillis()
      DatePickerDialog(this, { _, year, month, day ->
        updateTime(changedMealTime(at) { set(year, month, day) }) { field.text = date(at) }
      }, selected.get(Calendar.YEAR), selected.get(Calendar.MONTH), selected.get(Calendar.DAY_OF_MONTH)).apply {
        datePicker.minDate = now - DAY_MS
        datePicker.maxDate = now
      }.show()
    }
    ui.button(mealClock(at), whenRow) { field ->
      val selected = calendar()
      TimePickerDialog(this, { _, hour, minute ->
        updateTime(changedMealTime(at) {
          set(Calendar.HOUR_OF_DAY, hour)
          set(Calendar.MINUTE, minute)
        }) {
          field.text = mealClock(at)
        }
      }, selected.get(Calendar.HOUR_OF_DAY), selected.get(Calendar.MINUTE), true).show()
    }
    var speed = entry?.speed ?: session.selectedSpeed ?: MealSpeed.MEDIUM
    if (entry?.kind == MealKind.JUICE) {
      ui.label(MealSpeed.FAST.emoji + " " + mealSpeedLabel(MealSpeed.FAST), ui.amber)
    } else {
      ui.speed(speed) { speed = it }
    }
    ui.label(destination(entry))
    ui.button(getString(if (entry == null) R.string.meal_activity_add else R.string.meal_activity_update), primary = true) {
      val value = parseMealAmount(grams.text)
      if (value == null) {
        grams.error = getString(R.string.meal_activity_amount_invalid)
        grams.requestFocus()
        return@button
      }
      val now = System.currentTimeMillis()
      if (at !in (now - DAY_MS)..now) {
        Toast.makeText(this, R.string.meal_activity_bad_time, Toast.LENGTH_LONG).show()
        return@button
      }
      submit { MealActions.save(this, session, at, value, speed) }
    }
    ui.button(getString(android.R.string.cancel)) { if (entry == null) finish() else details(entry) }
    if (entry == null) grams.requestFocus()
  }

  private fun details(entry: MealEntry) {
    val title = getString(R.string.meal_widget_meal_title, mealKindLabel(entry.kind), mealAmount(entry.grams))
    val ui = MealActivityUi(this, entry.emoji + " " + title)
    ui.label(timeAndDate(entry.timeMs), ui.ink, 17f)
    ui.label(getString(R.string.meal_activity_window, mealSpeedLabel(entry.speed), timeAndDate(entry.endMs)))
    if (entry.kind == MealKind.JUICE) {
      ui.label(getString(R.string.meal_widget_check, timeAndDate(entry.timeMs + 15 * 60_000L)), ui.amber, 17f, true)
    }
    ui.label(getString(R.string.meal_activity_observed), ui.ink, 17f, true)
    val readings = measuredMealChange(session.history, entry.timeMs, minOf(entry.endMs, System.currentTimeMillis()))
    if (readings == null) {
      ui.label(getString(R.string.meal_activity_no_cgm))
    } else {
      val (before, after) = readings
      ui.label(getString(R.string.meal_activity_delta, signedDelta((after.sgv - before.sgv).toDouble())), ui.ink, 21f)
      val line = ui.row()
      for (point in listOf(before, after)) {
        ui.label(getString(R.string.meal_activity_point, mealClock(point.ts), point.sgv), parent = line)
      }
    }
    if (session.entries.any { it.id != entry.id && it.timeMs < entry.endMs && entry.timeMs < it.endMs }) {
      ui.label(getString(R.string.meal_activity_overlap), ui.amber)
    }
    session.comparison?.let { stats ->
      ui.label(getString(R.string.meal_activity_history, stats.count), ui.ink, 16f, true)
      val line = ui.row()
      for ((minute, delta) in listOf(15 to stats.delta15, 30 to stats.delta30, 60 to stats.delta60)) {
        ui.label(getString(R.string.meal_widget_speed_minutes, minute) + "\n" + signedDelta(delta), ui.mint, 16f, parent = line)
      }
    } ?: ui.label(getString(R.string.meal_activity_no_history))
    val state = entry.state
    val issue = when (state) {
      MealState.DENIED -> R.string.meal_activity_denied
      MealState.REJECTED -> R.string.meal_activity_rejected
      MealState.UNCONFIRMED -> R.string.meal_activity_unknown
      MealState.SYNCED -> R.string.meal_activity_synced
      else -> null
    }
    ui.label(mealStateLabel(state) + " · " + session.host, ui.ink, 16f, true)
    if (issue != null) ui.label(getString(issue), if (state == MealState.SYNCED) ui.muted else ui.amber)
    if (session.syncEnabled && entry.retryable) {
      val verb = if (state == MealState.UNCONFIRMED) R.string.meal_activity_verify else R.string.meal_activity_send
      ui.button(getString(verb), primary = true) { submit { MealActions.retry(this, session) } }
    }
    if (entry.editable) {
      val line = ui.row()
      if (entry.timeMs >= System.currentTimeMillis() - DAY_MS) {
        ui.button(getString(R.string.meal_activity_edit), line) { entryForm(entry) }
      }
      ui.button(getString(R.string.meal_activity_remove), line, color = ui.rose) {
        AlertDialog.Builder(this).setMessage(R.string.meal_activity_remove_confirm)
          .setNegativeButton(android.R.string.cancel, null)
          .setPositiveButton(R.string.meal_activity_remove) { _, _ -> submit { MealActions.remove(this, session) } }
          .show()
      }
    }
    ui.button(getString(R.string.meal_activity_close)) { finish() }
  }

  private fun signedDelta(value: Double) =
    "\u200e" + (if (value > 0) "+" else "") + mealGrams(value)

  private companion object {
    const val DAY_MS = 86_400_000L
  }
}
