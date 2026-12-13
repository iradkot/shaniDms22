package com.shanidms22.glucose

import java.util.Calendar
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MealActionActivityTest {
  @Test fun precisionAndDecimalKeyboard() {
    assertEquals(37.5, parseMealAmount("37,5"))
    assertEquals(37.5, parseMealAmount("37.5"))
    assertEquals(10.0, parseMealAmount("10"))
    listOf("", "-4", "0", "1,000", "5.45", "1e2", "NaN", "Infinity", "1000").forEach {
      assertNull(parseMealAmount(it))
    }
  }

  @Test fun editedLocalTimeIsStrictAndMinuteAligned() {
    val previous = Calendar.getInstance().apply {
      set(2026, Calendar.JANUARY, 2, 0, 15, 9)
      set(Calendar.MILLISECOND, 115)
    }
    val changed = changedMealTime(previous.timeInMillis) { set(2026, Calendar.JANUARY, 1, 23, 59) }
    val expected = Calendar.getInstance().apply { clear(); set(2026, Calendar.JANUARY, 1, 23, 59) }
    assertEquals(expected.timeInMillis, changed)
    assertNull(changedMealTime(previous.timeInMillis) { set(Calendar.HOUR_OF_DAY, 24) })
  }

  @Test fun observedEndpointsIgnoreFutureAndInvalidValuesAndRequireActualBaseline() {
    fun sample(minutes: Int, mg: Int = 105) = WidgetEntryPoint(1_000_000L + minutes * 60_000L, mg, null)
    val before = sample(-2, 85)
    val after = sample(11, 102)
    val readings = listOf(sample(-10), after, sample(16), sample(0, 1), before, sample(12, 601))
    fun compare(values: List<WidgetEntryPoint>, end: Int = 15) =
      measuredMealChange(values, sample(0).ts, sample(end).ts)
    assertEquals(before to after, compare(readings))
    assertNull(compare(readings - before))
    assertNull(compare(readings - after))
    assertNull(compare(readings, 25))
    assertNull(compare(listOf(before, sample(0)), 1))
  }
}
