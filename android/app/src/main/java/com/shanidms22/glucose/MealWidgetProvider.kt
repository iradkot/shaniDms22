package com.shanidms22.glucose

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.widget.RemoteViews
import com.shanidms22.MainActivity
import java.util.UUID

/** Per-instance navigation only. A new token retires the previous immutable launcher clicks. */
internal data class MealPanelState(
  val token: String = UUID.randomUUID().toString(),
  val journal: Boolean = false,
  val offset: Int = 0,
  val selected: MealKind? = null,
  val undoId: String? = null,
) {
  fun save(context: Context, widgetId: Int) {
    val encoded = listOf(token, journal, offset, selected?.name.orEmpty(), undoId.orEmpty()).joinToString("|")
    prefs(context).edit().putString(widgetId.toString(), encoded).apply()
  }

  companion object {
    private fun prefs(context: Context) = context.getSharedPreferences("meal_widget_ui", Context.MODE_PRIVATE)
    fun forget(context: Context, ids: IntArray? = null) {
      val edit = prefs(context).edit()
      if (ids == null) edit.clear() else ids.forEach { edit.remove(it.toString()) }
      edit.apply()
    }

    fun load(context: Context, widgetId: Int): MealPanelState {
      val parts = prefs(context).getString(widgetId.toString(), null)?.split('|')
      if (parts?.size != 5) return MealPanelState().also { it.save(context, widgetId) }
      return MealPanelState(parts[0], parts[1].toBoolean(), parts[2].toIntOrNull() ?: 0,
        MealKind.entries.find { it.name == parts[3] }, parts[4].ifBlank { null })
    }
  }
}

class MealWidgetProvider : BaseGlucoseWidgetProvider() {
  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    MealPanelState.forget(context, appWidgetIds)
    super.onDeleted(context, appWidgetIds)
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != CLICK) return super.onReceive(context, intent)
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    if (id !in ids(context)) return
    runCatching {
      GlucoseWidgetCredentialStore.withConfigurationLock {
        val store = MealStore.active(context) ?: return@withConfigurationLock
        if (intent.getStringExtra(MealActions.SCOPE) != store.scope) return@withConfigurationLock
        val command = MealCommand.entries.find { it.name == intent.getStringExtra(MealActions.COMMAND) }
          ?: return@withConfigurationLock
        val state = MealPanelState.load(context, id)
        if (state.token != intent.getStringExtra(TOKEN)) return@withConfigurationLock
        dispatch(context, id, store, state, command, System.currentTimeMillis())
      }
    }
    refresh(context)
  }

  companion object {
    private const val CLICK = "com.shanidms22.glucose.MEAL_WIDGET_CLICK"
    private const val TOKEN = "panelToken"

    internal fun ids(context: Context): IntArray = AppWidgetManager.getInstance(context)
      .getAppWidgetIds(ComponentName(context, MealWidgetProvider::class.java))

    internal fun dispatch(context: Context, id: Int, store: MealStore, previous: MealPanelState,
      command: MealCommand, now: Long) {
      val state = previous.copy(token = UUID.randomUUID().toString(), selected = null, undoId = null)
      val next = when (command) {
        MealCommand.GRAPH -> state.copy(journal = false, offset = 0)
        MealCommand.JOURNAL -> state.copy(journal = true, offset = 0)
        MealCommand.NEWER -> state.copy(offset = (state.offset - 3).coerceAtLeast(0))
        MealCommand.OLDER -> state.copy(offset = state.offset + 3)
        MealCommand.CANCEL -> state
        MealCommand.SMALL, MealCommand.MEDIUM, MealCommand.LARGE -> state.copy(selected = MealKind.valueOf(command.name))
        MealCommand.UNDO -> {
          val entry = previous.undoId?.let(store::get)
          if (entry != null && entry.editable && now < entry.sendAfterMs) store.remove(entry.id)
          state
        }
        MealCommand.JUICE, MealCommand.FAST, MealCommand.NORMAL, MealCommand.SLOW -> {
          val kind = if (command == MealCommand.JUICE) MealKind.JUICE else previous.selected ?: return
          val speed = when (command) {
            MealCommand.NORMAL -> MealSpeed.MEDIUM
            MealCommand.SLOW -> MealSpeed.SLOW
            else -> MealSpeed.FAST
          }
          // A racing second instance must not silently duplicate a recent preset.
          if (recentRepeat(store.recent(now), kind, now)) return
          val meal = MealActions.quick(context, store, kind, speed, now)
          state.copy(offset = 0, undoId = meal.id)
        }
        else -> return
      }
      next.save(context, id)
    }

    private fun recentRepeat(recent: List<MealEntry>, kind: MealKind, now: Long) =
      recent.any { it.kind == kind && now - it.timeMs in 0 until 60_000L }

    internal fun refreshAfterUndo(context: Context, delay: Long) {
      val app = context.applicationContext
      // A process restart is safe. The persisted deadline is checked again at tap time.
      Handler(Looper.getMainLooper()).postDelayed({ runCatching { refresh(app) } }, delay)
    }

    internal fun refresh(context: Context) {
      val ids = ids(context)
      if (ids.isEmpty()) return
      GlucoseWidgetCredentialStore.withConfigurationLock {
        val manager = AppWidgetManager.getInstance(context)
        val now = System.currentTimeMillis()
        val store = runCatching { MealStore.active(context) }.getOrNull()
        val settings = store?.settings() ?: MealSettings()
        val recent = store?.recent(now).orEmpty()
        // Never postpone an earlier check because another action was recorded.
        val checks = recent.filter { it.kind == MealKind.JUICE && now <= it.endMs }
          .map { it.timeMs + 15 * 60_000L }
        val check = checks.filter { it >= now }.minOrNull() ?: checks.maxOrNull()
        for (id in ids) {
          val state = MealPanelState.load(context, id)
          val opts = manager.getAppWidgetOptions(id)
          val page = when {
            state.selected != null -> MealPage.SPEED
            state.journal -> MealPage.JOURNAL
            else -> MealPage.GRAPH
          }
          val entries = store?.page(now, state.offset).orEmpty()
          val undo = state.undoId?.let { store?.get(it) }?.takeIf { it.editable && now < it.sendAfterMs }
          val width = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 280)
          val height = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 250)
          val view = MealWidgetView(
            width, height,
            now, page, state.selected, entries.take(if (state.journal) 3 else 2),
            entries.size > 3, state.offset > 0, settings.presets, store != null, settings.syncEnabled, undo, check,
          )
          fun render(size: MealWidgetView) = MealWidgetRenderer.render(context, size) { command ->
            val index = when (command) {
              MealCommand.FIRST -> 0
              MealCommand.SECOND -> 1
              MealCommand.THIRD -> 2
              else -> -1
            }
            val repeat = when (command) {
              MealCommand.JUICE -> recentRepeat(recent, MealKind.JUICE, now)
              MealCommand.FAST, MealCommand.NORMAL, MealCommand.SLOW ->
                state.selected?.let { recentRepeat(recent, it, now) } == true
              else -> false
            }
            val target = if (repeat && command != MealCommand.JUICE) MealCommand.CUSTOM else command
            val activity = repeat || index >= 0 || command == MealCommand.SETTINGS || command == MealCommand.CUSTOM
            val speed = if (repeat) when (command) {
              MealCommand.FAST -> MealSpeed.FAST
              MealCommand.NORMAL -> MealSpeed.MEDIUM
              MealCommand.SLOW -> MealSpeed.SLOW
              else -> null
            } else null
            pending(context, id, state, store?.scope, target, activity, entries.getOrNull(index)?.id, speed)
          }
          val maxWidth = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, width).coerceAtLeast(width)
          val maxHeight = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, height).coerceAtLeast(height)
          val views = if (width == maxWidth && height == maxHeight) render(view)
          else RemoteViews(render(view.copy(widthDp = maxWidth)), render(view.copy(heightDp = maxHeight)))
          manager.updateAppWidget(id, views)
        }
      }
    }

    private fun pending(context: Context, id: Int, state: MealPanelState, scope: String?,
      command: MealCommand, activity: Boolean, entryId: String?, speed: MealSpeed?): PendingIntent {
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      if (command == MealCommand.OPEN_APP) {
        return PendingIntent.getActivity(context, id, Intent(context, MainActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), flags)
      }
      val intent = Intent(context, if (activity) MealActionActivity::class.java else MealWidgetProvider::class.java)
        .setAction(CLICK)
        .setData(Uri.Builder().scheme("shani-meals").authority("widget").appendPath(id.toString())
          .appendPath(scope.orEmpty()).appendPath(state.token).appendPath(command.name)
          .appendPath(speed?.name.orEmpty()).appendPath(entryId.orEmpty()).build())
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        .putExtra(TOKEN, state.token)
        .putExtra(MealActions.SCOPE, scope)
        .putExtra(MealActions.COMMAND, command.name)
        .putExtra(MealActions.KIND, state.selected?.name)
        .putExtra(MealActions.SPEED, speed?.name)
        .putExtra(MealActions.ENTRY, entryId)
      return if (activity) PendingIntent.getActivity(context, id, intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
        else PendingIntent.getBroadcast(context, id, intent, flags)
    }
  }
}
