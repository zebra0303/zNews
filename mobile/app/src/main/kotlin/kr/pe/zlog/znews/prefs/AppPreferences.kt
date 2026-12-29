package kr.pe.zlog.znews.prefs

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import kr.pe.zlog.znews.ui.theme.AppColorTheme
import kr.pe.zlog.znews.ui.theme.AppThemeMode

/**
 * Persists lightweight reader preferences (text zoom & ad-block toggle) across app restarts.
 */
class AppPreferences(private val prefs: SharedPreferences) {

  constructor(context: Context) : this(
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
  )

  var adBlockEnabled: Boolean
    get() = prefs.getBoolean(KEY_AD_BLOCK_ENABLED, DEFAULT_AD_BLOCK_ENABLED)
    set(value) {
      prefs.edit { putBoolean(KEY_AD_BLOCK_ENABLED, value) }
    }

  var articleTextZoom: Int
    get() = clampTextZoom(prefs.getInt(KEY_ARTICLE_TEXT_ZOOM, DEFAULT_TEXT_ZOOM))
    set(value) {
      prefs.edit { putInt(KEY_ARTICLE_TEXT_ZOOM, clampTextZoom(value)) }
    }

  var colorTheme: AppColorTheme
    get() = AppColorTheme.fromId(prefs.getString(KEY_COLOR_THEME, AppColorTheme.DEFAULT.id))
    set(value) {
      prefs.edit { putString(KEY_COLOR_THEME, value.id) }
    }

  var themeMode: AppThemeMode
    get() = AppThemeMode.fromId(prefs.getString(KEY_THEME_MODE, AppThemeMode.DEFAULT.id))
    set(value) {
      prefs.edit { putString(KEY_THEME_MODE, value.id) }
    }

  fun savePendingAuthNonce(verifier: String, nowMs: Long = System.currentTimeMillis()) {
    prefs.edit(commit = true) {
      putString(KEY_PENDING_AUTH_NONCE, verifier)
      putLong(KEY_PENDING_AUTH_NONCE_EXPIRES_AT, nowMs + PENDING_AUTH_NONCE_TTL_MS)
    }
  }

  fun consumePendingAuthNonce(nowMs: Long = System.currentTimeMillis()): String? {
    val verifier = prefs.getString(KEY_PENDING_AUTH_NONCE, null)
    val expiresAt = prefs.getLong(KEY_PENDING_AUTH_NONCE_EXPIRES_AT, 0L)
    clearPendingAuthNonce()
    return if (!verifier.isNullOrBlank() && nowMs <= expiresAt) verifier else null
  }

  fun clearPendingAuthNonce() {
    prefs.edit(commit = true) {
      remove(KEY_PENDING_AUTH_NONCE)
      remove(KEY_PENDING_AUTH_NONCE_EXPIRES_AT)
    }
  }

  companion object {
    private const val PREFS_NAME = "znews_reader_prefs"
    private const val KEY_AD_BLOCK_ENABLED = "ad_block_enabled"
    private const val KEY_ARTICLE_TEXT_ZOOM = "article_text_zoom"
    private const val KEY_COLOR_THEME = "color_theme"
    private const val KEY_THEME_MODE = "theme_mode"
    private const val KEY_PENDING_AUTH_NONCE = "pending_auth_nonce"
    private const val KEY_PENDING_AUTH_NONCE_EXPIRES_AT = "pending_auth_nonce_expires_at"

    const val PENDING_AUTH_NONCE_TTL_MS = 10 * 60 * 1000L
    const val DEFAULT_AD_BLOCK_ENABLED = true
    const val DEFAULT_TEXT_ZOOM = 100
    const val MIN_TEXT_ZOOM = 80
    const val MAX_TEXT_ZOOM = 140
    const val TEXT_ZOOM_STEP = 10

    fun clampTextZoom(value: Int): Int = value.coerceIn(MIN_TEXT_ZOOM, MAX_TEXT_ZOOM)
  }
}
