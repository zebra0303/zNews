package kr.pe.zlog.znews.webview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScrollPositionTrackerTest {

  @Test
  fun captureStoresNativeScrollAndAcceptsMatchingGenerationJsValue() {
    val tracker = ScrollPositionTracker()
    assertFalse(tracker.hasSavedPosition())

    val gen = tracker.capture(1840)
    assertTrue(tracker.hasSavedPosition())
    assertEquals(1840, tracker.savedNativeScrollY())
    assertNull(tracker.savedJsScrollY())

    tracker.recordJsScrollY(gen, "612")
    assertEquals(612, tracker.savedJsScrollY())
    val script = tracker.buildRestoreJs()
    assertNotNull(script)
    assertTrue(script!!.contains("(612);"))
  }

  @Test
  fun staleGenerationJsCallbackIsIgnored() {
    val tracker = ScrollPositionTracker()
    val gen1 = tracker.capture(500)
    val gen2 = tracker.capture(2400)

    tracker.recordJsScrollY(gen1, "160")
    assertNull(tracker.savedJsScrollY())

    tracker.recordJsScrollY(gen2, "800.4")
    assertEquals(800, tracker.savedJsScrollY())
  }

  @Test
  fun invalidAndNegativeValuesAreHandledSafely() {
    assertNull(ScrollPositionTracker.parseJsScrollY(null))
    assertNull(ScrollPositionTracker.parseJsScrollY("null"))
    assertNull(ScrollPositionTracker.parseJsScrollY("undefined"))
    assertNull(ScrollPositionTracker.parseJsScrollY("NaN"))
    assertEquals(0, ScrollPositionTracker.parseJsScrollY("-25"))
    assertEquals(1235, ScrollPositionTracker.parseJsScrollY("\"1234.6\""))
  }

  @Test
  fun clearResetsSavedStateAndInvalidatesPendingCapture() {
    val tracker = ScrollPositionTracker()
    val gen = tracker.capture(900)
    tracker.clear()

    assertFalse(tracker.hasSavedPosition())
    assertNull(tracker.savedNativeScrollY())
    tracker.recordJsScrollY(gen, "300")
    assertNull(tracker.savedJsScrollY())
    assertNull(tracker.buildRestoreJs())
  }
}
