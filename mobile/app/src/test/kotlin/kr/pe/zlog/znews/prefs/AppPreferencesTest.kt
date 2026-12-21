package kr.pe.zlog.znews.prefs

import org.junit.Assert.assertEquals
import org.junit.Test

class AppPreferencesTest {

  @Test
  fun clampsTextZoomWithinSupportedBounds() {
    assertEquals(AppPreferences.MIN_TEXT_ZOOM, AppPreferences.clampTextZoom(50))
    assertEquals(AppPreferences.MIN_TEXT_ZOOM, AppPreferences.clampTextZoom(80))
    assertEquals(110, AppPreferences.clampTextZoom(110))
    assertEquals(AppPreferences.MAX_TEXT_ZOOM, AppPreferences.clampTextZoom(140))
    assertEquals(AppPreferences.MAX_TEXT_ZOOM, AppPreferences.clampTextZoom(200))
  }
}
