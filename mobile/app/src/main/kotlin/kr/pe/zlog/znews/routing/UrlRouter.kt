package kr.pe.zlog.znews.routing

import java.net.URI

enum class AppTab {
  ZNEWS,
  ARTICLE_VIEWER,
}

enum class ZNewsRoute {
  KEEP_IN_ZNEWS,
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

object UrlRouter {
  const val ZNEWS_HOME_URL = "https://znews.zlog.pe.kr/"
  const val ZNEWS_HOST = "znews.zlog.pe.kr"

  private val EXTERNAL_INTENT_SCHEMES = setOf("mailto", "tel", "sms", "intent", "market")
  private val HTTP_SCHEMES = setOf("http", "https")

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
      ZNewsRoute.KEEP_IN_ZNEWS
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
