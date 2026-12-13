package com.shanidms22.glucose

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.SharedPreferences
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

/** Real native vault, SQLite and UI state. No real credentials, network or upload jobs. */
@RunWith(AndroidJUnit4::class)
class MealSyncIntegrationTest {
  private class Fixture(base: Context) : ContextWrapper(base), WidgetAccountSession {
    val owner = "meal-test-" + UUID.randomUUID()
    override var currentWidgetOwnerId: String? = owner
    override fun getApplicationContext() = this
    private val names = mutableSetOf<String>()
    override fun getSharedPreferences(name: String, mode: Int): SharedPreferences {
      val key = owner + name
      names.add(key)
      return baseContext.getSharedPreferences(key, mode)
    }
    fun connect(user: String = owner, source: String = "a".repeat(40)): MealStore {
      currentWidgetOwnerId = user
      val before = GlucoseWidgetCredentialStore.readSyncConfiguration(this)
      assertTrue(GlucoseWidgetCredentialStore.writeSyncConfiguration(this, "https://synthetic.example",
        "synthetic-token", true, user, source).effectiveEnabled)
      MealStore.connectionChanged(this, before, GlucoseWidgetCredentialStore.readSyncConfiguration(this))
      return requireNotNull(MealStore.active(this))
    }
    fun cleanup() {
      MealStore.deleteOwner(this, owner)
      MealStore.deleteOwner(this, owner + "-other")
      names.forEach { baseContext.deleteSharedPreferences(it) }
    }
  }

  private fun fixture(block: Fixture.(MealStore) -> Unit) {
    val context = Fixture(InstrumentationRegistry.getInstrumentation().targetContext)
    try { context.block(context.connect()) } finally { context.cleanup() }
  }

  private fun MealStore.queue(state: MealState = MealState.QUEUED): MealEntry {
    configure(MealPresets(), true)
    return MealEntry(UUID.randomUUID().toString(), System.currentTimeMillis(), 10.0,
      MealKind.JUICE, MealSpeed.FAST, state).also(::save)
  }

  @Test fun widgetTapsSaveLocallyOnceAndRespectTheUndoDeadline() = fixture { store ->
    val now = System.currentTimeMillis()
    fun tap(command: MealCommand, time: Long, id: Int = 1) =
      MealWidgetProvider.dispatch(this, id, store, MealPanelState.load(this, id), command, time)

    tap(MealCommand.JUICE, now)
    tap(MealCommand.JUICE, now + 1, 2)
    val juice = store.recent(now + 1).single()
    assertEquals(10.0, juice.grams, 0.0)
    assertEquals(MealState.LOCAL, juice.state)
    assertEquals(MealSpeed.FAST, juice.speed)
    tap(MealCommand.UNDO, now + 500)
    assertNull(store.get(juice.id))
    store.configure(MealPresets(medium = 42.5), false)
    tap(MealCommand.MEDIUM, now + 1000)
    assertTrue(store.recent(now + 1000).isEmpty())
    tap(MealCommand.SLOW, now + 2000)
    tap(MealCommand.UNDO, now + 18_000)
    val meal = store.recent(now + 18_000).single()
    assertEquals(42.5, meal.grams, 0.0)
    assertEquals(MealSpeed.SLOW, meal.speed)
    store.configure(MealPresets(), true)
    assertTrue(store.pending().isEmpty())
  }

  @Test fun preciseEditorKeepsSpeedAndRejectsChangedSettingsOrSource() = fixture { store ->
    val intent = Intent().putExtra(MealActions.SCOPE, store.scope)
      .putExtra(MealActions.COMMAND, MealCommand.CUSTOM.name)
      .putExtra(MealActions.SPEED, MealSpeed.SLOW.name)
      .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 17)
    val session = requireNotNull(MealActions.session(this, intent))
    val now = System.currentTimeMillis()
    assertEquals(MealSpeed.SLOW, session.selectedSpeed)
    assertTrue(MealActions.save(this, session, now, 14.5, MealSpeed.SLOW))
    assertEquals(store.recent(now).single().id, MealPanelState.load(this, 17).undoId)
    store.configure(MealPresets(juice = 8.0), false)
    assertFalse(MealActions.save(this, session, now, 14.5, MealSpeed.SLOW))
    assertTrue(connect(source = "b".repeat(40)).recent(now).isEmpty())
    assertNull(MealActions.session(this, intent))
    assertFalse(MealActions.save(this, session, now, 14.5, MealSpeed.SLOW))
  }

  @Test fun retryBeforeClaimAndCrashAfterClaimCannotPostTwice() = fixture { store ->
    val meal = store.queue()
    assertTrue(MealTransfer.attempt(this, store.scope, meal.id) { _, _, _, _, _ -> MealUploadResult.RETRY })
    assertEquals(meal, store.get(meal.id))
    assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, verify, current, claim ->
      assertFalse(verify)
      assertTrue(current())
      assertTrue(claim())
      assertFalse(claim())
      assertEquals(MealState.SENDING, store.get(meal.id)?.state)
      throw java.io.IOException()
    })
    assertEquals(MealState.UNCONFIRMED, store.get(meal.id)?.state)

    // Simulate process death with the durable pre-POST marker still present.
    store.save(meal.copy(state = MealState.SENDING))
    assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, verify, _, claim ->
      assertTrue(verify)
      assertFalse(claim())
      MealUploadResult.SYNCED
    })
    assertEquals(MealState.SYNCED, store.get(meal.id)?.state)
    assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, _, _, _ -> throw AssertionError() })
  }

  @Test fun changedEntryOrDisabledSyncDuringPreflightPreventsSending() = fixture { store ->
    val meal = store.queue()
    val edited = meal.copy(grams = 11.5)
    assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, _, current, claim ->
      store.save(edited)
      assertFalse(current())
      assertFalse(claim())
      MealUploadResult.RETRY
    })
    assertEquals(edited, store.get(meal.id))
    assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, _, _, claim ->
      store.configure(MealPresets(), false)
      assertFalse(claim())
      MealUploadResult.DENIED
    })
    assertEquals(MealState.LOCAL, store.get(meal.id)?.state)
  }

  @Test fun permissionFailureDoesNotAuthorizeResubmittingAnUnconfirmedRecord() = fixture { store ->
    for (state in listOf(MealState.QUEUED, MealState.SENDING)) {
      val meal = store.queue(state)
      assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, _, _, _ -> MealUploadResult.DENIED })
      val expected = if (state == MealState.QUEUED) MealState.DENIED else MealState.UNCONFIRMED
      assertEquals(expected, store.get(meal.id)?.state)
    }
  }

  @Test fun switchingAccountsPausesWritesAndDeletionDoesNotTouchTheOtherOwner() = fixture { store ->
    val meal = store.queue()
    val other = store.queue(MealState.SENDING)
    store.capture(listOf(WidgetEntryPoint(meal.timeMs, 123, null)), meal.timeMs)
    assertEquals(123, store.samples(meal.timeMs).single().sgv)
    currentWidgetOwnerId = null
    assertNull(MealStore.active(this))
    assertFalse(MealTransfer.attempt(this, store.scope, meal.id) { _, _, _, _, _ -> throw AssertionError() })
    val second = connect(owner + "-other")
    assertFalse(second.settings().syncEnabled)
    assertEquals(MealState.LOCAL, store.get(meal.id)?.state)
    assertEquals(MealState.UNCONFIRMED, store.get(other.id)?.state)
    assertNull(second.get(meal.id))
    val secondEntry = second.queue()
    assertFalse(GlucoseWidgetCredentialStore.deleteAccount(this, owner, setOf("a".repeat(40))))
    assertNull(store.get(meal.id))
    assertTrue(store.samples(meal.timeMs).isEmpty())
    assertFalse(store.settings().syncEnabled)
    assertEquals(secondEntry, second.get(secondEntry.id))
  }
}
