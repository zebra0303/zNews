package kr.pe.zlog.znews.auth

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import kr.pe.zlog.znews.ui.theme.AppThemeMode
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

data class NoncePair(
  val verifier: String,
  val challenge: String,
)

object MobileAuthHelper {
  private val secureRandom = SecureRandom()
  private val PREFERRED_CUSTOM_TABS_PACKAGES = listOf(
    "com.android.chrome",
    "com.chrome.beta",
    "com.chrome.dev",
    "com.sec.android.app.sbrowser",
  )

  /**
   * Generates a PKCE-style nonce verifier and SHA-256 base64url challenge pair
   * binding the Chrome Custom Tab OAuth flow to this app instance.
   */
  fun generateNoncePair(): NoncePair {
    val bytes = ByteArray(32)
    secureRandom.nextBytes(bytes)
    val encoder = Base64.getUrlEncoder().withoutPadding()
    val verifier = encoder.encodeToString(bytes)
    val digest = MessageDigest.getInstance("SHA-256")
      .digest(verifier.toByteArray(StandardCharsets.US_ASCII))
    val challenge = encoder.encodeToString(digest)
    return NoncePair(verifier = verifier, challenge = challenge)
  }

  fun launchCustomTab(
    context: Context,
    url: String,
    themeMode: AppThemeMode = AppThemeMode.DEFAULT,
  ): Boolean {
    val uri = url.toUri()
    return try {
      val customTabsPackage =
        CustomTabsClient.getPackageName(context, PREFERRED_CUSTOM_TABS_PACKAGES)
          ?: CustomTabsClient.getPackageName(context, null)
      val colorScheme = when (themeMode) {
        AppThemeMode.DARK -> CustomTabsIntent.COLOR_SCHEME_DARK
        AppThemeMode.LIGHT -> CustomTabsIntent.COLOR_SCHEME_LIGHT
        AppThemeMode.SYSTEM -> CustomTabsIntent.COLOR_SCHEME_SYSTEM
      }
      val customTabsIntent = CustomTabsIntent.Builder()
        .setShowTitle(true)
        .setColorScheme(colorScheme)
        .build()
      if (!customTabsPackage.isNullOrBlank()) {
        customTabsIntent.intent.setPackage(customTabsPackage)
      }
      customTabsIntent.launchUrl(context, uri)
      true
    } catch (_: ActivityNotFoundException) {
      launchSystemBrowserFallback(context, uri)
    } catch (_: Exception) {
      launchSystemBrowserFallback(context, uri)
    }
  }

  private fun launchSystemBrowserFallback(context: Context, uri: android.net.Uri): Boolean {
    return try {
      val intent = Intent(Intent.ACTION_VIEW, uri).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    } catch (_: Exception) {
      false
    }
  }
}
