package kr.pe.zlog.znews.ui.theme

import kr.pe.zlog.znews.webview.WebViewFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ThemePaletteTest {

  @Test
  fun parsesAllSixWebColorThemesAndFallsBackSafely() {
    assertEquals(AppColorTheme.INDIGO, AppColorTheme.fromIdOrNull("indigo"))
    assertEquals(AppColorTheme.OCEAN, AppColorTheme.fromIdOrNull("OCEAN"))
    assertEquals(AppColorTheme.EMERALD, AppColorTheme.fromIdOrNull(" emerald "))
    assertEquals(AppColorTheme.AMBER, AppColorTheme.fromIdOrNull("amber"))
    assertEquals(AppColorTheme.ROSE, AppColorTheme.fromIdOrNull("rose"))
    assertEquals(AppColorTheme.SLATE, AppColorTheme.fromIdOrNull("slate"))

    assertNull(AppColorTheme.fromIdOrNull("unknown"))
    assertNull(AppColorTheme.fromIdOrNull(null))
    assertEquals(AppColorTheme.DEFAULT, AppColorTheme.fromId("unknown"))
  }

  @Test
  fun parsesAllThemeModesAndBuildsDistinctColorSchemes() {
    assertEquals(AppThemeMode.SYSTEM, AppThemeMode.fromIdOrNull("system"))
    assertEquals(AppThemeMode.LIGHT, AppThemeMode.fromIdOrNull("light"))
    assertEquals(AppThemeMode.DARK, AppThemeMode.fromIdOrNull("DARK"))
    assertNull(AppThemeMode.fromIdOrNull("auto"))
    assertEquals(AppThemeMode.DEFAULT, AppThemeMode.fromId("auto"))

    val indigoLight = buildZNewsColorScheme(AppColorTheme.INDIGO, darkTheme = false)
    val emeraldLight = buildZNewsColorScheme(AppColorTheme.EMERALD, darkTheme = false)
    val emeraldDark = buildZNewsColorScheme(AppColorTheme.EMERALD, darkTheme = true)

    assertNotEquals(indigoLight.primary, emeraldLight.primary)
    assertNotEquals(emeraldLight.background, emeraldDark.background)
  }

  @Test
  fun parsesJsSyncedThemePayloadCleanly() {
    assertEquals(Pair("ocean", "dark"), WebViewFactory.parseSyncedThemeResult("\"ocean|dark\""))
    assertEquals(Pair("rose", null), WebViewFactory.parseSyncedThemeResult("\"rose|\""))
    assertEquals(Pair(null, "light"), WebViewFactory.parseSyncedThemeResult("\"|light\""))
    assertNull(WebViewFactory.parseSyncedThemeResult("\"|\""))
    assertNull(WebViewFactory.parseSyncedThemeResult("null"))
    assertNull(WebViewFactory.parseSyncedThemeResult(null))
  }
}
