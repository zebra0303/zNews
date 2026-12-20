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

  private fun parseUri(rawUrl: String?): URI? {
    val trimmed = rawUrl?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    return try {
      URI(trimmed)
    } catch (_: Exception) {
      null
    }
  }

  fun routeFromZNews(rawUrl: String?): ZNewsRoute {
    val uri = parseUri(rawUrl) ?: return ZNewsRoute.BLOCK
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
    val uri = parseUri(rawUrl) ?: return ArticleRoute.BLOCK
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
    val uri = parseUri(rawUrl) ?: return ""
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
