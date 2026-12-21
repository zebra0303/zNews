package kr.pe.zlog.znews.prefs

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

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

  companion object {
    private const val PREFS_NAME = "znews_reader_prefs"
    private const val KEY_AD_BLOCK_ENABLED = "ad_block_enabled"
    private const val KEY_ARTICLE_TEXT_ZOOM = "article_text_zoom"

    const val DEFAULT_AD_BLOCK_ENABLED = true
    const val DEFAULT_TEXT_ZOOM = 100
    const val MIN_TEXT_ZOOM = 80
    const val MAX_TEXT_ZOOM = 140
    const val TEXT_ZOOM_STEP = 10

    fun clampTextZoom(value: Int): Int = value.coerceIn(MIN_TEXT_ZOOM, MAX_TEXT_ZOOM)
  }
}
