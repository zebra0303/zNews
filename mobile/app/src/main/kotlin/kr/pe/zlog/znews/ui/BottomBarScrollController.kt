package kr.pe.zlog.znews.ui

/**
 * Pure state machine deciding whether the bottom navigation dock should be visible
 * as the user scrolls a WebView.
 *
 * - Finger swipe up (reading down, `scrollY` increasing past [HIDE_MIN_SCROLL_Y_PX]) hides the dock
 *   once cumulative downward travel reaches [HIDE_THRESHOLD_PX].
 * - Finger swipe down (scrolling back toward top, `scrollY` decreasing) reveals the dock once
 *   cumulative upward travel reaches [SHOW_THRESHOLD_PX] or near top (`scrollY <= TOP_REVEAL_SCROLL_Y_PX`).
 * - Tab switches and new page loads call [resetAndShow] with a brief suppression window so
 *   programmatic scroll restoration never hides the dock unexpectedly.
 */
class BottomBarScrollController(
  private val hideThresholdPx: Int = HIDE_THRESHOLD_PX,
  private val showThresholdPx: Int = SHOW_THRESHOLD_PX,
  private val hideMinScrollYPx: Int = HIDE_MIN_SCROLL_Y_PX,
  private val topRevealScrollYPx: Int = TOP_REVEAL_SCROLL_Y_PX,
) {
  var isVisible: Boolean = true
    private set

  private var accumulatedDeltaPx: Int = 0
  private var suppressHideUntilMs: Long = 0L

  fun onScrollChanged(
    scrollY: Int,
    oldScrollY: Int,
    nowElapsedMs: Long,
  ): Boolean {
    val safeY = scrollY.coerceAtLeast(0)
    val deltaY = safeY - oldScrollY.coerceAtLeast(0)
    if (deltaY == 0) return isVisible

    if (safeY <= topRevealScrollYPx) {
      accumulatedDeltaPx = 0
      isVisible = true
      return isVisible
    }

    if (nowElapsedMs < suppressHideUntilMs) {
      accumulatedDeltaPx = 0
      return isVisible
    }

    // Reset hysteresis accumulator immediately on direction change for crisp response.
    if ((deltaY > 0 && accumulatedDeltaPx < 0) || (deltaY < 0 && accumulatedDeltaPx > 0)) {
      accumulatedDeltaPx = 0
    }
    accumulatedDeltaPx += deltaY

    if (accumulatedDeltaPx >= hideThresholdPx && safeY >= hideMinScrollYPx) {
      isVisible = false
      accumulatedDeltaPx = 0
    } else if (accumulatedDeltaPx <= -showThresholdPx) {
      isVisible = true
      accumulatedDeltaPx = 0
    }

    return isVisible
  }

  fun resetAndShow(
    nowElapsedMs: Long,
    suppressDurationMs: Long = DEFAULT_SUPPRESS_DURATION_MS,
  ): Boolean {
    isVisible = true
    accumulatedDeltaPx = 0
    suppressHideUntilMs = nowElapsedMs + suppressDurationMs.coerceAtLeast(0L)
    return isVisible
  }

  companion object {
    const val HIDE_THRESHOLD_PX = 28
    const val SHOW_THRESHOLD_PX = 20
    const val HIDE_MIN_SCROLL_Y_PX = 72
    const val TOP_REVEAL_SCROLL_Y_PX = 24
    const val DEFAULT_SUPPRESS_DURATION_MS = 400L
  }
}
