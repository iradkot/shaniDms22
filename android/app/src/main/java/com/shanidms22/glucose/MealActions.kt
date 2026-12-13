package com.shanidms22.glucose

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import java.util.UUID

/** Shared mutation path for the launcher and the non-exported full-screen editor. */
internal object MealActions {
  private const val UNDO_MS = 15_000L
  const val SCOPE = "mealSource"
  const val COMMAND = "mealCommand"
  const val KIND = "mealKind"
  const val SPEED = "mealSpeed"
  const val ENTRY = "mealId"

  /** Snapshot only while the editor's account and destination are still active. No network under lock. */
  fun checkAccess(context: Context, scope: String): MealAccess {
    fun current() = GlucoseWidgetCredentialStore.withConfigurationLock {
      val config = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as? WidgetSyncConfiguration.Ready
      config?.takeIf { MealSource.from(it, MealStore.owner(context))?.scope == scope }
    }
    val config = current() ?: return MealAccess.UNKNOWN
    val result = MealNightscout.checkAccess(config, { current() == config })
    return if (current() == config) result else MealAccess.UNKNOWN
  }

  fun session(context: Context, intent: Intent): MealSession? =
    GlucoseWidgetCredentialStore.withConfigurationLock {
      val store = MealStore.active(context)?.takeIf { it.scope == intent.getStringExtra(SCOPE) }
        ?: return@withConfigurationLock null
      val command = MealCommand.entries.find { it.name == intent.getStringExtra(COMMAND) }
        ?: return@withConfigurationLock null
      val selected = MealKind.entries.find { it.name == intent.getStringExtra(KIND) }
      val entry = intent.getStringExtra(ENTRY)?.let { store.get(it) ?: return@withConfigurationLock null }
      val settings = store.settings()
      val now = System.currentTimeMillis()
      val meals = if (entry == null) emptyList() else store.comparisonEntries(now)
      val samples = if (entry == null) emptyList() else
        (GlucoseWidgetUpdater.mealHistory(context) + store.samples(now)).distinctBy { it.ts }.sortedBy { it.ts }
      MealSession(store.scope, store.source.host, command, entry, settings.presets, settings.syncEnabled,
        samples, meals, selected, entry?.let { compareMeals(it, meals, samples, now) },
        MealSpeed.entries.find { it.name == intent.getStringExtra(SPEED) },
        intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID))
    }

  /** Reject stale editor submissions, including settings changes and a worker claiming the entry. */
  private fun mutate(context: Context, session: MealSession, change: (MealStore) -> Boolean): Boolean {
    val changed = runCatching {
      GlucoseWidgetCredentialStore.withConfigurationLock {
        val store = MealStore.active(context) ?: return@withConfigurationLock false
        if (store.scope != session.scope || store.settings() != MealSettings(session.presets, session.syncEnabled) ||
          session.entry?.let { store.get(it.id) != it } == true) return@withConfigurationLock false
        change(store)
      }
    }.getOrDefault(false)
    runCatching { MealWidgetProvider.refresh(context) }
    return changed
  }

  fun configure(context: Context, session: MealSession, presets: MealPresets, syncEnabled: Boolean) =
    mutate(context, session) { store ->
      if (session.command != MealCommand.SETTINGS || !presets.valid()) return@mutate false
      store.configure(presets, syncEnabled)
      MealPanelState.forget(context)
      true
    }

  fun save(context: Context, session: MealSession, timeMs: Long, grams: Double, speed: MealSpeed) =
    mutate(context, session) { store ->
      val old = session.entry
      val kind = when {
        old?.kind == MealKind.JUICE || session.command == MealCommand.JUICE -> MealKind.JUICE
        old != null && old.grams == grams -> old.kind
        old == null && session.selected != null && session.selected != MealKind.CUSTOM &&
          grams == session.presets.grams(session.selected) -> session.selected
        else -> MealKind.CUSTOM
      }
      val now = System.currentTimeMillis()
      if (old?.editable == false || timeMs !in (now - 86_400_000L)..now || !validMealGrams(grams) ||
        (kind == MealKind.JUICE && speed != MealSpeed.FAST)) return@mutate false
      val send = session.syncEnabled && (old == null || old.state == MealState.QUEUED)
      val meal = MealEntry(old?.id ?: UUID.randomUUID().toString(), timeMs, grams, kind, speed)
      persist(context, store, meal, send, now)
      if (old == null && session.widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
        MealPanelState(undoId = meal.id).save(context, session.widgetId)
      }
      true
    }

  fun remove(context: Context, session: MealSession) = mutate(context, session) { store ->
    val old = session.entry ?: return@mutate false
    old.editable && store.remove(old.id)
  }

  fun retry(context: Context, session: MealSession) = mutate(context, session) { store ->
    val old = session.entry ?: return@mutate false
    if (!old.retryable || !session.syncEnabled) return@mutate false
    val state = if (old.state == MealState.UNCONFIRMED) MealState.SENDING else MealState.QUEUED
    schedule(context, store, old.copy(state = state, sendAfterMs = System.currentTimeMillis()))
    true
  }

  /** Caller holds the configuration lock. The UI never supplies a numeric amount in its Intent. */
  fun quick(context: Context, store: MealStore, kind: MealKind, speed: MealSpeed, now: Long): MealEntry {
    val settings = store.settings()
    val meal = MealEntry(UUID.randomUUID().toString(), now, settings.presets.grams(kind), kind, speed)
    return persist(context, store, meal, settings.syncEnabled, now)
  }

  private fun persist(context: Context, store: MealStore, meal: MealEntry, send: Boolean, now: Long): MealEntry {
    val entry = meal.copy(state = if (send) MealState.QUEUED else MealState.LOCAL, sendAfterMs = now + UNDO_MS)
    schedule(context, store, entry)
    MealWidgetProvider.refreshAfterUndo(context, UNDO_MS)
    runCatching { store.capture(GlucoseWidgetUpdater.mealHistory(context), now) }
    return entry
  }

  private fun schedule(context: Context, store: MealStore, entry: MealEntry) {
    store.save(entry)
    // Local persistence comes first. The regular sync lifecycle also recovers interrupted scheduling.
    runCatching { MealUploadWorker.enqueue(context, store.scope, entry, replace = true) }
  }
}
