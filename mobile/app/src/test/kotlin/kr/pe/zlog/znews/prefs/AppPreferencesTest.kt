package kr.pe.zlog.znews.prefs

import android.content.SharedPreferences
import kr.pe.zlog.znews.ui.theme.AppColorTheme
import kr.pe.zlog.znews.ui.theme.AppThemeMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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

  @Test
  fun persistsAndConsumesPendingAuthNonceOnceWithinTtl() {
    val prefs = AppPreferences(InMemorySharedPreferences())
    val t0 = 1_700_000_000_000L

    prefs.savePendingAuthNonce("verifier-abc-123", nowMs = t0)
    assertEquals("verifier-abc-123", prefs.consumePendingAuthNonce(nowMs = t0 + 1_000L))
    // Single-use: subsequent consume returns null
    assertNull(prefs.consumePendingAuthNonce(nowMs = t0 + 2_000L))
  }

  @Test
  fun rejectsAndClearsExpiredPendingAuthNonce() {
    val prefs = AppPreferences(InMemorySharedPreferences())
    val t0 = 1_700_000_000_000L

    prefs.savePendingAuthNonce("verifier-expired", nowMs = t0)
    assertNull(
      prefs.consumePendingAuthNonce(nowMs = t0 + AppPreferences.PENDING_AUTH_NONCE_TTL_MS + 1L),
    )
    assertNull(prefs.consumePendingAuthNonce(nowMs = t0))
  }

  @Test
  fun clearsPendingAuthNonceExplicitly() {
    val prefs = AppPreferences(InMemorySharedPreferences())
    val t0 = 1_700_000_000_000L

    prefs.savePendingAuthNonce("verifier-clear", nowMs = t0)
    prefs.clearPendingAuthNonce()
    assertNull(prefs.consumePendingAuthNonce(nowMs = t0))
  }

  @Test
  fun persistsSyncedColorThemeAndThemeMode() {
    val prefs = AppPreferences(InMemorySharedPreferences())
    assertEquals(AppColorTheme.DEFAULT, prefs.colorTheme)
    assertEquals(AppThemeMode.DEFAULT, prefs.themeMode)

    prefs.colorTheme = AppColorTheme.EMERALD
    prefs.themeMode = AppThemeMode.DARK

    assertEquals(AppColorTheme.EMERALD, prefs.colorTheme)
    assertEquals(AppThemeMode.DARK, prefs.themeMode)
  }

  private class InMemorySharedPreferences : SharedPreferences {
    private val data = LinkedHashMap<String, Any?>()

    override fun getAll(): MutableMap<String, *> = HashMap(data)
    override fun getString(key: String?, defValue: String?): String? =
      if (data.containsKey(key)) data[key] as? String else defValue
    @Suppress("UNCHECKED_CAST")
    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
      if (data.containsKey(key)) (data[key] as? Set<String>)?.toMutableSet() else defValues
    override fun getInt(key: String?, defValue: Int): Int =
      (data[key] as? Int) ?: defValue
    override fun getLong(key: String?, defValue: Long): Long =
      (data[key] as? Long) ?: defValue
    override fun getFloat(key: String?, defValue: Float): Float =
      (data[key] as? Float) ?: defValue
    override fun getBoolean(key: String?, defValue: Boolean): Boolean =
      (data[key] as? Boolean) ?: defValue
    override fun contains(key: String?): Boolean = data.containsKey(key)
    override fun registerOnSharedPreferenceChangeListener(
      listener: SharedPreferences.OnSharedPreferenceChangeListener?,
    ) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(
      listener: SharedPreferences.OnSharedPreferenceChangeListener?,
    ) = Unit

    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
      private val pending = LinkedHashMap<String, Any?>()
      private val removals = HashSet<String>()
      private var clearAll = false

      override fun putString(key: String?, value: String?) = apply {
        if (key != null) pending[key] = value
      }
      override fun putStringSet(key: String?, values: MutableSet<String>?) = apply {
        if (key != null) pending[key] = values?.toSet()
      }
      override fun putInt(key: String?, value: Int) = apply {
        if (key != null) pending[key] = value
      }
      override fun putLong(key: String?, value: Long) = apply {
        if (key != null) pending[key] = value
      }
      override fun putFloat(key: String?, value: Float) = apply {
        if (key != null) pending[key] = value
      }
      override fun putBoolean(key: String?, value: Boolean) = apply {
        if (key != null) pending[key] = value
      }
      override fun remove(key: String?) = apply {
        if (key != null) {
          removals.add(key)
          pending.remove(key)
        }
      }
      override fun clear() = apply {
        clearAll = true
        pending.clear()
        removals.clear()
      }
      override fun commit(): Boolean {
        if (clearAll) data.clear()
        removals.forEach { data.remove(it) }
        pending.forEach { (k, v) -> data[k] = v }
        return true
      }
      override fun apply() {
        commit()
      }
    }
  }
}
