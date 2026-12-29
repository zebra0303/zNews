package kr.pe.zlog.znews.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BottomBarScrollControllerTest {

  @Test
  fun hidesWhenScrollingDownPastThresholdAndShowsWhenScrollingUp() {
    val controller = BottomBarScrollController()
    assertTrue(controller.isVisible)

    // Small scroll near top keeps dock visible
    assertTrue(controller.onScrollChanged(scrollY = 40, oldScrollY = 0, nowElapsedMs = 1_000L))

    // Finger swipe up (reading down past minY + hideThreshold) hides dock
    assertFalse(controller.onScrollChanged(scrollY = 120, oldScrollY = 40, nowElapsedMs = 1_100L))

    // Tiny upward jitter below showThreshold keeps dock hidden
    assertFalse(controller.onScrollChanged(scrollY = 110, oldScrollY = 120, nowElapsedMs = 1_200L))

    // Continued scroll back up past showThreshold reveals dock
    assertTrue(controller.onScrollChanged(scrollY = 95, oldScrollY = 110, nowElapsedMs = 1_300L))
  }

  @Test
  fun alwaysRevealsNearTopOfPage() {
    val controller = BottomBarScrollController()
    assertFalse(controller.onScrollChanged(scrollY = 200, oldScrollY = 80, nowElapsedMs = 1_000L))
    assertTrue(controller.onScrollChanged(scrollY = 10, oldScrollY = 20, nowElapsedMs = 1_100L))
  }

  @Test
  fun suppressesHidingDuringTabSwitchScrollRestorationWindow() {
    val controller = BottomBarScrollController()
    assertFalse(controller.onScrollChanged(scrollY = 250, oldScrollY = 100, nowElapsedMs = 1_000L))

    // Tab switch reveals dock and suppresses programmatic scrollTo restore for 400ms
    assertTrue(controller.resetAndShow(nowElapsedMs = 2_000L, suppressDurationMs = 400L))
    assertTrue(controller.onScrollChanged(scrollY = 300, oldScrollY = 0, nowElapsedMs = 2_150L))

    // After suppression expires, normal downward reading hides dock again
    assertFalse(controller.onScrollChanged(scrollY = 360, oldScrollY = 300, nowElapsedMs = 2_500L))
  }
}
