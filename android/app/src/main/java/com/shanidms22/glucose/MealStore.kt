package com.shanidms22.glucose

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.security.MessageDigest

/** The launcher can run before React starts or after its authentication boundary unmounts. */
interface WidgetAccountSession {
  val currentWidgetOwnerId: String?
}

private fun digest(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
  .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }

internal data class MealSource(val scope: String, val host: String) {
  companion object {
    fun from(config: WidgetSyncConfiguration.Ready, signedIn: String?): MealSource? {
      val owner = config.ownerUserId?.takeIf { it.isNotBlank() && it != "e2e-product-user" } ?: return null
      if (owner != signedIn || config.sourceIdentity?.matches(Regex("[0-9a-f]{40}")) != true) return null
      val url = safeMealSite(config.baseUrl) ?: return null
      val host = url.rawAuthority + url.rawPath
      return MealSource(digest(owner) + "." + digest(config.sourceIdentity + "|" + host), host)
    }
  }
}

internal data class MealSettings(val presets: MealPresets = MealPresets(), val syncEnabled: Boolean = false)

/** All reads and writes run under the widget configuration lock. No credentials in this database. */
internal class MealStore private constructor(
  private val db: SQLiteDatabase,
  val source: MealSource,
) {
  val scope get() = source.scope

  companion object {
    @Volatile private var helper: MealDatabase? = null
    @Synchronized private fun database(context: Context): SQLiteDatabase {
      val instance = helper ?: MealDatabase(context.applicationContext).also { helper = it }
      return instance.writableDatabase
    }

    fun owner(context: Context) = runCatching {
      (context.applicationContext as? WidgetAccountSession)?.currentWidgetOwnerId
    }.getOrNull()

    fun active(context: Context): MealStore? {
      val config = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as? WidgetSyncConfiguration.Ready ?: return null
      return open(context, config)
    }

    fun open(context: Context, config: WidgetSyncConfiguration.Ready): MealStore? {
      val source = MealSource.from(config, owner(context)) ?: return null
      return MealStore(database(context), source)
    }

    fun deleteOwner(context: Context, owner: String) {
      val prefix = digest(owner) + ".%"
      val db = database(context)
      db.beginTransaction()
      try {
        for (table in listOf("preferences", "samples", "meals")) db.delete(table, "scope LIKE ?", arrayOf(prefix))
        db.setTransactionSuccessful()
      } finally { db.endTransaction() }
      // Even if the scheduler is unavailable, the missing row makes a redelivered job inert.
      runCatching { androidx.work.WorkManager.getInstance(context).cancelAllWorkByTag("meal." + digest(owner)) }
    }

    fun connectionChanged(context: Context, old: WidgetSyncConfiguration, current: WidgetSyncConfiguration) {
      fun source(config: WidgetSyncConfiguration) = (config as? WidgetSyncConfiguration.Ready)?.let {
        MealSource.from(it, it.ownerUserId)
      }
      val previous = source(old)
      if (previous != source(current)) {
        MealPanelState.forget(context)
        if (previous != null) MealStore(database(context), previous).pause()
      }
    }
  }

  fun settings(): MealSettings = db.rawQuery(
    "SELECT juice, small, medium, large, sync FROM preferences WHERE scope=?", arrayOf(scope)
  ).use { c ->
    if (!c.moveToFirst()) return MealSettings()
    MealSettings(MealPresets(c.getDouble(0), c.getDouble(1), c.getDouble(2), c.getDouble(3)), c.getInt(4) == 1)
  }

  fun configure(presets: MealPresets, sync: Boolean) {
    db.beginTransaction()
    try {
      db.replaceOrThrow("preferences", null, ContentValues().apply {
        put("scope", scope)
        put("juice", presets.juice)
        put("small", presets.small)
        put("medium", presets.medium)
        put("large", presets.large)
        put("sync", sync)
      })
      if (!sync) pause()
      db.setTransactionSuccessful()
    } finally { db.endTransaction() }
  }

  /** Reconnecting later must not silently upload reports left over from a prior session. */
  fun pause() {
    db.execSQL("""UPDATE meals SET state=CASE state WHEN 'QUEUED' THEN 'LOCAL' ELSE 'UNCONFIRMED' END
      WHERE scope=? AND state IN ('QUEUED','SENDING')""", arrayOf(scope))
  }

  private fun rows(where: String, vararg args: String, suffix: String = ""): List<MealEntry> =
    db.rawQuery("""SELECT id,time_ms,grams,kind,speed,state,after_ms FROM meals
      WHERE scope=? AND ($where) ORDER BY time_ms DESC, rowid DESC $suffix""", arrayOf(scope, *args)).use { c ->
      buildList {
        while (c.moveToNext()) add(MealEntry(c.getString(0), c.getLong(1), c.getDouble(2),
          MealKind.valueOf(c.getString(3)), MealSpeed.valueOf(c.getString(4)),
          MealState.valueOf(c.getString(5)), c.getLong(6)))
      }
    }

  fun get(id: String) = rows("id=?", id).firstOrNull()
  fun pending() = rows("state IN ('QUEUED','SENDING')")
  fun recent(now: Long) = rows("time_ms BETWEEN ? AND ?", (now - 24 * 60 * 60_000L).toString(), now.toString())
  // Include reports just before the retained samples so overlapping meals are still excluded.
  fun comparisonEntries(now: Long) = rows("time_ms BETWEEN ? AND ?", (now - 92 * 86_400_000L).toString(), now.toString())
  fun page(now: Long, offset: Int) = rows("time_ms<=?", now.toString(), suffix = "LIMIT 4 OFFSET ${offset.coerceAtLeast(0)}")

  fun save(entry: MealEntry) {
    db.execSQL("""INSERT OR REPLACE INTO meals(scope,id,time_ms,grams,kind,speed,state,after_ms)
      VALUES (?,?,?,?,?,?,?,?)""", arrayOf(scope, entry.id, entry.timeMs, entry.grams, entry.kind.name,
        entry.speed.name, entry.state.name, entry.sendAfterMs))
  }

  /** Reuse validated CGM readings. Save only the first hour and the actual endpoint of each window. */
  fun capture(history: List<WidgetEntryPoint>, now: Long) {
    db.delete("samples", "scope=? AND ts<?", arrayOf(scope, (now - 91 * 86_400_000L).toString()))
    val meals = recent(now)
    if (meals.isEmpty() || history.isEmpty()) return
    db.beginTransaction()
    try {
      for (point in history) {
        if (point.ts > now || point.sgv !in 20..600) continue
        if (meals.none { point.ts in (it.timeMs - CGM_SAMPLE_MS)..(it.timeMs + 60 * 60_000L) ||
            point.ts in (it.endMs - CGM_SAMPLE_MS)..it.endMs }) continue
        db.execSQL("INSERT OR IGNORE INTO samples(scope,ts,sgv) VALUES (?,?,?)", arrayOf(scope, point.ts, point.sgv))
        db.execSQL("UPDATE samples SET sgv=? WHERE scope=? AND ts=? AND sgv!=?",
          arrayOf(point.sgv, scope, point.ts, point.sgv))
      }
      db.setTransactionSuccessful()
    } finally { db.endTransaction() }
  }

  fun samples(now: Long): List<WidgetEntryPoint> =
    db.rawQuery("SELECT ts,sgv FROM samples WHERE scope=? AND ts BETWEEN ? AND ? ORDER BY ts",
      arrayOf(scope, (now - 91 * 86_400_000L).toString(), now.toString())).use { c ->
      buildList { while (c.moveToNext()) add(WidgetEntryPoint(c.getLong(0), c.getInt(1), null)) }
    }

  fun remove(id: String) = db.delete("meals", "scope=? AND id=?", arrayOf(scope, id)) == 1
}

private class MealDatabase(context: Context) : SQLiteOpenHelper(context, "widget_food_v1.db", null, 1) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("""CREATE TABLE samples(scope TEXT NOT NULL, ts INTEGER NOT NULL, sgv INTEGER NOT NULL,
      PRIMARY KEY(scope, ts))""")
    db.execSQL("""CREATE TABLE preferences(scope TEXT PRIMARY KEY, juice REAL NOT NULL,
      small REAL NOT NULL, medium REAL NOT NULL, large REAL NOT NULL, sync INTEGER NOT NULL)""")
    db.execSQL("""CREATE TABLE meals(scope TEXT NOT NULL, id TEXT NOT NULL, time_ms INTEGER NOT NULL,
      grams REAL NOT NULL, kind TEXT NOT NULL, speed TEXT NOT NULL, state TEXT NOT NULL,
      after_ms INTEGER NOT NULL, PRIMARY KEY(scope, id))""")
    db.execSQL("CREATE INDEX meal_time ON meals(scope,time_ms)")
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = error("Unsupported meal database upgrade")
}
