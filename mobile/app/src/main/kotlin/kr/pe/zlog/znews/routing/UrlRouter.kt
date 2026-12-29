package kr.pe.zlog.znews.routing

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

enum class AppTab {
  ZNEWS,
  ARTICLE_VIEWER,
}

enum class ZNewsRoute {
  KEEP_IN_ZNEWS,
  OPEN_GOOGLE_AUTH,
  OPEN_IN_ARTICLE_VIEWER,
  OPEN_EXTERNAL_INTENT,
  BLOCK,
}

enum class ArticleRoute {
  KEEP_IN_ARTICLE_VIEWER,
  OPEN_EXTERNAL_INTENT,
  BLOCK,
}

enum class BackAction {
  GO_BACK_ARTICLE,
  SWITCH_TO_ZNEWS,
  GO_BACK_ZNEWS,
  EXIT_APP,
}

sealed class MobileAuthCallbackResult {
  data class Success(val code: String) : MobileAuthCallbackResult()
  data class Failure(val error: String) : MobileAuthCallbackResult()
}

object UrlRouter {
  const val ZNEWS_HOME_URL = "https://znews.zlog.pe.kr/"
  const val ZNEWS_HOST = "znews.zlog.pe.kr"
  const val GOOGLE_AUTH_START_PATH = "/api/auth/google/start"
  const val MOBILE_EXCHANGE_URL = "https://znews.zlog.pe.kr/api/auth/mobile/exchange"
  const val LOGIN_URL = "https://znews.zlog.pe.kr/login"

  const val AUTH_CALLBACK_SCHEME = "znews"
  const val AUTH_CALLBACK_HOST = "auth"
  const val AUTH_CALLBACK_PATH = "/callback"

  private val EXTERNAL_INTENT_SCHEMES = setOf("mailto", "tel", "sms", "intent", "market")
  private val HTTP_SCHEMES = setOf("http", "https")
  private val TRANSFER_CODE_RE = Regex("^[A-Za-z0-9_-]{16,128}$")
  private val ERROR_CODE_RE = Regex("^[a-z0-9_]{1,64}$")

  /**
   * Parses a raw URL tolerating unencoded path/query/fragment characters (e.g. `|`, `[`, `]`,
   * spaces, or stray `%`) commonly found in Korean press links, while rejecting malformed
   * authorities or empty strings.
   */
  fun parseSafeUri(rawUrl: String?): URI? {
    val trimmed = rawUrl?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    try {
      return URI(trimmed)
    } catch (_: Exception) {
      // Retry after percent-encoding illegal characters outside scheme/authority
    }
    return try {
      URI(encodeIllegalUriChars(trimmed))
    } catch (_: Exception) {
      null
    }
  }

  private fun encodeIllegalUriChars(raw: String): String {
    val schemeSep = raw.indexOf("://")
    val pathStart = if (schemeSep >= 0) {
      val authorityStart = schemeSep + 3
      val firstSlash = raw.indexOf('/', authorityStart)
      val firstQuery = raw.indexOf('?', authorityStart)
      val firstHash = raw.indexOf('#', authorityStart)
      listOf(firstSlash, firstQuery, firstHash).filter { it >= 0 }.minOrNull() ?: raw.length
    } else {
      0
    }

    val sb = StringBuilder(raw.length + 16)
    sb.append(raw, 0, pathStart)
    for (i in pathStart until raw.length) {
      when (val ch = raw[i]) {
        ' ' -> sb.append("%20")
        '"' -> sb.append("%22")
        '<' -> sb.append("%3C")
        '>' -> sb.append("%3E")
        '\\' -> sb.append("%5C")
        '^' -> sb.append("%5E")
        '`' -> sb.append("%60")
        '{' -> sb.append("%7B")
        '|' -> sb.append("%7C")
        '}' -> sb.append("%7D")
        '[' -> sb.append("%5B")
        ']' -> sb.append("%5D")
        '%' -> {
          val hasHexPair = i + 2 < raw.length && isHexDigit(raw[i + 1]) && isHexDigit(raw[i + 2])
          if (hasHexPair) sb.append('%') else sb.append("%25")
        }
        else -> sb.append(ch)
      }
    }
    return sb.toString()
  }

  private fun isHexDigit(ch: Char): Boolean =
    ch in '0'..'9' || ch in 'a'..'f' || ch in 'A'..'F'

  private fun parseQueryParams(rawQuery: String?): Map<String, String> {
    if (rawQuery.isNullOrBlank()) return emptyMap()
    val map = LinkedHashMap<String, String>()
    for (pair in rawQuery.split('&')) {
      val eq = pair.indexOf('=')
      if (eq <= 0) continue
      val key = try {
        URLDecoder.decode(pair.substring(0, eq), StandardCharsets.UTF_8.name())
      } catch (_: Exception) {
        continue
      }
      val value = try {
        URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8.name())
      } catch (_: Exception) {
        continue
      }
      map[key] = value
    }
    return map
  }

  private fun encodeQueryValue(value: String): String =
    URLEncoder.encode(value, StandardCharsets.UTF_8.name())

  fun routeFromZNews(rawUrl: String?): ZNewsRoute {
    val uri = parseSafeUri(rawUrl) ?: return ZNewsRoute.BLOCK
    val scheme = uri.scheme?.lowercase() ?: return ZNewsRoute.BLOCK

    if (scheme in EXTERNAL_INTENT_SCHEMES) {
      return ZNewsRoute.OPEN_EXTERNAL_INTENT
    }
    if (scheme !in HTTP_SCHEMES) {
      return ZNewsRoute.BLOCK
    }

    val host = uri.host?.lowercase() ?: return ZNewsRoute.BLOCK
    return if (host == ZNEWS_HOST) {
      if (uri.path?.trimEnd('/') == GOOGLE_AUTH_START_PATH) {
        ZNewsRoute.OPEN_GOOGLE_AUTH
      } else {
        ZNewsRoute.KEEP_IN_ZNEWS
      }
    } else {
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER
    }
  }

  fun routeFromArticleViewer(rawUrl: String?): ArticleRoute {
    val uri = parseSafeUri(rawUrl) ?: return ArticleRoute.BLOCK
    val scheme = uri.scheme?.lowercase() ?: return ArticleRoute.BLOCK

    if (scheme in EXTERNAL_INTENT_SCHEMES) {
      return ArticleRoute.OPEN_EXTERNAL_INTENT
    }
    if (scheme !in HTTP_SCHEMES) {
      return ArticleRoute.BLOCK
    }

    val host = uri.host?.lowercase() ?: return ArticleRoute.BLOCK
    return if (host.isNotEmpty()) {
      ArticleRoute.KEEP_IN_ARTICLE_VIEWER
    } else {
      ArticleRoute.BLOCK
    }
  }

  /**
   * Builds the Chrome Custom Tab OAuth start URL preserving any safe relative `next` target.
   */
  fun buildAndroidGoogleAuthUrl(rawStartUrl: String, nonceChallenge: String): String {
    val parsed = parseSafeUri(rawStartUrl)
    val params = parseQueryParams(parsed?.rawQuery)
    val rawNext = params["next"]?.trim()
    val safeNext = if (
      !rawNext.isNullOrEmpty() &&
      rawNext.startsWith("/") &&
      !rawNext.startsWith("//") &&
      !rawNext.contains('\\')
    ) {
      rawNext
    } else {
      null
    }

    val base = "https://$ZNEWS_HOST$GOOGLE_AUTH_START_PATH"
    val query = buildList {
      add("client=android")
      add("nonce_challenge=${encodeQueryValue(nonceChallenge)}")
      if (safeNext != null) {
        add("next=${encodeQueryValue(safeNext)}")
      }
    }.joinToString("&")
    return "$base?$query"
  }

  fun parseAuthCallbackUri(rawUri: String?): MobileAuthCallbackResult? {
    val uri = parseSafeUri(rawUri) ?: return null
    if (uri.scheme?.lowercase() != AUTH_CALLBACK_SCHEME) return null
    if (uri.host?.lowercase() != AUTH_CALLBACK_HOST) return null
    val path = uri.path ?: ""
    if (path != AUTH_CALLBACK_PATH && !path.startsWith("$AUTH_CALLBACK_PATH/")) return null

    val params = parseQueryParams(uri.rawQuery)
    val code = params["code"]?.trim()
    if (!code.isNullOrEmpty()) {
      return if (TRANSFER_CODE_RE.matches(code)) {
        MobileAuthCallbackResult.Success(code)
      } else {
        MobileAuthCallbackResult.Failure("google_state_invalid")
      }
    }

    val error = params["error"]?.trim()?.lowercase()
    return if (!error.isNullOrEmpty() && ERROR_CODE_RE.matches(error)) {
      MobileAuthCallbackResult.Failure(error)
    } else {
      MobileAuthCallbackResult.Failure("google_failed")
    }
  }

  fun buildMobileExchangeUrl(code: String, nonceVerifier: String): String =
    "$MOBILE_EXCHANGE_URL?code=${encodeQueryValue(code)}&nonce=${encodeQueryValue(nonceVerifier)}"

  fun buildMobileExchangePostBody(code: String, nonceVerifier: String): ByteArray =
    "code=${encodeQueryValue(code)}&nonce=${encodeQueryValue(nonceVerifier)}"
      .toByteArray(StandardCharsets.UTF_8)

  fun buildMobileResumePostBody(nonceVerifier: String): ByteArray =
    "nonce=${encodeQueryValue(nonceVerifier)}&mode=resume"
      .toByteArray(StandardCharsets.UTF_8)

  fun buildLoginErrorUrl(errorCode: String): String {
    val safeCode = if (ERROR_CODE_RE.matches(errorCode)) errorCode else "google_failed"
    return "$LOGIN_URL?error=${encodeQueryValue(safeCode)}"
  }

  fun extractDisplayHost(rawUrl: String?): String {
    val uri = parseSafeUri(rawUrl) ?: return ""
    val host = uri.host?.lowercase().orEmpty()
    return host.removePrefix("www.")
  }

  fun resolveBackAction(
    currentTab: AppTab,
    zNewsCanGoBack: Boolean,
    articleCanGoBack: Boolean,
  ): BackAction = when (currentTab) {
    AppTab.ARTICLE_VIEWER ->
      if (articleCanGoBack) BackAction.GO_BACK_ARTICLE else BackAction.SWITCH_TO_ZNEWS
    AppTab.ZNEWS ->
      if (zNewsCanGoBack) BackAction.GO_BACK_ZNEWS else BackAction.EXIT_APP
  }
}
