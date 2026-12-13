package com.shanidms22.glucose

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Queue identifiers, never the credentials, host, meal contents or owner ID. */
class MealUploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
    val scope = inputData.getString(SCOPE) ?: return@withContext Result.failure()
    val id = inputData.getString(ENTRY) ?: return@withContext Result.failure()
    val retry = MealTransfer.attempt(applicationContext, scope, id)
    runCatching { MealWidgetProvider.refresh(applicationContext) }
    if (retry) Result.retry() else Result.success()
  }

  internal companion object {
    private const val SCOPE = "meal.scope"
    private const val ENTRY = "meal.entry"

    private fun workName(id: String) = "meal." + id
    fun updates(context: Context, id: String) =
      WorkManager.getInstance(context).getWorkInfosForUniqueWorkFlow(workName(id))

    fun enqueue(context: Context, scope: String, entry: MealEntry, replace: Boolean = false) {
      if (!entry.pending) return
      val work = OneTimeWorkRequestBuilder<MealUploadWorker>()
        .setInputData(workDataOf(SCOPE to scope, ENTRY to entry.id))
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .setInitialDelay((entry.sendAfterMs - System.currentTimeMillis()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
        .addTag("meal." + scope.substringBefore('.'))
        .build()
      WorkManager.getInstance(context).enqueueUniqueWork(
        workName(entry.id), if (replace) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP, work,
      )
    }

    fun recover(context: Context) = GlucoseWidgetCredentialStore.withConfigurationLock {
      val store = MealStore.active(context) ?: return@withConfigurationLock
      recover(context, store)
    }

    fun recover(context: Context, store: MealStore) {
      if (store.settings().syncEnabled) store.pending().forEach { enqueue(context, store.scope, it) }
    }
  }
}

internal typealias MealTransport = (WidgetSyncConfiguration.Ready, MealEntry, Boolean, () -> Boolean, () -> Boolean) -> MealUploadResult

internal object MealTransfer {
  /** Never hold the account lock over network I/O. Crash recovery after SENDING is read-only. */
  fun attempt(
    context: Context,
    scope: String,
    id: String,
    now: Long = System.currentTimeMillis(),
    send: MealTransport = { config, entry, verify, current, claim ->
      MealNightscout.sync(config, entry, verify, stillCurrent = current, beforePost = claim)
    },
  ): Boolean {
    val (config, store, entry) = GlucoseWidgetCredentialStore.withConfigurationLock {
      val config = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as? WidgetSyncConfiguration.Ready
        ?: return@withConfigurationLock null
      val store = MealStore.open(context, config)?.takeIf { it.scope == scope && it.settings().syncEnabled }
        ?: return@withConfigurationLock null
      val entry = store.get(id)?.takeIf { it.pending } ?: return@withConfigurationLock null
      Triple(config, store, entry)
    } ?: return false
    if (entry.sendAfterMs > now) return true

    var expected = entry
    fun active(): Boolean {
      val actual = GlucoseWidgetCredentialStore.readSyncConfiguration(context) as? WidgetSyncConfiguration.Ready ?: return false
      return config.copy(liveMode = actual.liveMode) == actual && MealStore.owner(context) == actual.ownerUserId &&
        store.settings().syncEnabled && store.get(id) == expected
    }
    fun claim(): Boolean = GlucoseWidgetCredentialStore.withConfigurationLock {
      if (expected.state != MealState.QUEUED || !active()) return@withConfigurationLock false
      expected = expected.copy(state = MealState.SENDING)
      store.save(expected)
      true
    }

    val outcome = try {
      send(config, entry, entry.state == MealState.SENDING,
        { GlucoseWidgetCredentialStore.withConfigurationLock { active() } }, ::claim)
    } catch (_: Exception) {
      if (expected.state == MealState.SENDING) MealUploadResult.UNCONFIRMED else MealUploadResult.RETRY
    }
    return GlucoseWidgetCredentialStore.withConfigurationLock {
      if (!active()) return@withConfigurationLock false
      val newState = when {
        outcome == MealUploadResult.SYNCED -> MealState.SYNCED
        // In particular, permission failures while reconciling an earlier POST
        // must not re-enable the normal submit path.
        entry.state == MealState.SENDING -> MealState.UNCONFIRMED
        outcome == MealUploadResult.DENIED -> MealState.DENIED
        outcome == MealUploadResult.REJECTED -> MealState.REJECTED
        outcome == MealUploadResult.RETRY && expected.state == MealState.QUEUED -> return@withConfigurationLock true
        else -> MealState.UNCONFIRMED
      }
      store.save(expected.copy(state = newState))
      false
    }
  }
}
