package kr.pe.zlog.znews.webview

import kotlin.math.roundToInt

/**
 * Tracks and restores a WebView's vertical scroll position across tab switches.
 *
 * Uses both a synchronous native Android `WebView.scrollY` fallback and an async
 * JS `window.scrollY` capture guarded by a monotonic generation counter so fast
 * tab switches never apply stale coordinates.
 */
class ScrollPositionTracker {
  private var captureGeneration: Int = 0
  private var nativeScrollY: Int? = null
  private var jsScrollY: Int? = null

  /**
   * Synchronously records the current native scroll offset right before leaving a tab.
   * Returns a generation token to pass into [recordJsScrollY].
   */
  fun capture(currentNativeScrollY: Int): Int {
    captureGeneration += 1
    nativeScrollY = currentNativeScrollY.coerceAtLeast(0)
    jsScrollY = null
    return captureGeneration
  }

  /**
   * Records the CSS-pixel `window.scrollY` reported by JS if [generation] is still current.
   */
  fun recordJsScrollY(generation: Int, rawJsResult: String?) {
    if (generation != captureGeneration) return
    val parsed = parseJsScrollY(rawJsResult) ?: return
    jsScrollY = parsed
  }

  fun hasSavedPosition(): Boolean = nativeScrollY != null || jsScrollY != null

  fun savedNativeScrollY(): Int? = nativeScrollY

  fun savedJsScrollY(): Int? = jsScrollY

  /**
   * Builds JS that restores the saved CSS-pixel scroll offset across the current frame,
   * next animation frame, and a short post-layout check (cancelled immediately on user touch/scroll).
   */
  fun buildRestoreJs(): String? {
    val targetY = jsScrollY ?: return null
    return buildRestoreScrollScript(targetY)
  }

  fun clear() {
    captureGeneration += 1
    nativeScrollY = null
    jsScrollY = null
  }

  companion object {
    /**
     * Blurs the currently focused element (preventing Chromium from auto-scrolling a
     * previously clicked `<a>` tag back into view when the WebView becomes visible)
     * and returns the current vertical scroll offset in CSS pixels.
     */
    const val CAPTURE_AND_BLUR_JS: String =
      "(function(){try{if(document.activeElement&&document.activeElement.blur){document.activeElement.blur();}}catch(e){}return Math.round(window.scrollY||document.documentElement.scrollTop||document.body.scrollTop||0);})();"

    fun parseJsScrollY(raw: String?): Int? {
      val cleaned = raw?.trim()?.trim('"') ?: return null
      if (cleaned.isEmpty() || cleaned == "null" || cleaned == "undefined") return null
      val numeric = cleaned.toDoubleOrNull() ?: return null
      if (!numeric.isFinite()) return null
      return numeric.roundToInt().coerceAtLeast(0)
    }

    fun buildRestoreScrollScript(targetCssY: Int): String {
      val safeY = targetCssY.coerceAtLeast(0)
      return """
        (function(targetY){
          var cancelled = false;
          var cancel = function(){ cancelled = true; };
          var opts = { passive: true, once: true };
          window.addEventListener('touchstart', cancel, opts);
          window.addEventListener('wheel', cancel, opts);
          var apply = function(){
            if (cancelled) return;
            try {
              if (document.activeElement && document.activeElement.blur) {
                document.activeElement.blur();
              }
            } catch (e) {}
            window.scrollTo({ top: targetY, left: 0, behavior: 'instant' });
          };
          apply();
          requestAnimationFrame(apply);
          setTimeout(function(){
            apply();
            window.removeEventListener('touchstart', cancel);
            window.removeEventListener('wheel', cancel);
          }, 120);
        })($safeY);
      """.trimIndent()
    }
  }
}
