package kr.pe.zlog.znews

import android.os.Bundle
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kr.pe.zlog.znews.routing.AppTab
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.ui.ZNewsMobileApp
import kr.pe.zlog.znews.ui.theme.ZNewsTheme
import kr.pe.zlog.znews.webview.WebViewFactory
import kr.pe.zlog.znews.webview.WebViewPageState

class MainActivity : ComponentActivity() {

  private lateinit var zNewsWebView: WebView
  private lateinit var articleWebView: WebView

  private var currentTab by mutableStateOf(AppTab.ZNEWS)
  private var hasOpenedArticle by mutableStateOf(false)
  private var adBlockEnabled by mutableStateOf(true)
  private var zNewsState by mutableStateOf(WebViewPageState(url = UrlRouter.ZNEWS_HOME_URL))
  private var articleState by mutableStateOf(WebViewPageState())

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()

    articleWebView = WebViewFactory.createArticleWebView(
      context = this,
      onStateChanged = { nextState -> articleState = nextState },
      isAdBlockEnabled = { adBlockEnabled },
    )

    zNewsWebView = WebViewFactory.createZNewsWebView(
      context = this,
      onStateChanged = { nextState -> zNewsState = nextState },
      onOpenArticle = { articleUrl ->
        hasOpenedArticle = true
        articleState = WebViewPageState(
          url = articleUrl,
          title = UrlRouter.extractDisplayHost(articleUrl),
          isLoading = true,
          progress = 10,
        )
        articleWebView.stopLoading()
        articleWebView.loadUrl(articleUrl)
        currentTab = AppTab.ARTICLE_VIEWER
      },
    )

    setContent {
      ZNewsTheme {
        ZNewsMobileApp(
          currentTab = currentTab,
          zNewsWebView = zNewsWebView,
          articleWebView = articleWebView,
          zNewsState = zNewsState,
          articleState = articleState,
          hasOpenedArticle = hasOpenedArticle,
          adBlockEnabled = adBlockEnabled,
          onSelectTab = { tab -> currentTab = tab },
          onToggleAdBlock = {
            adBlockEnabled = !adBlockEnabled
            if (hasOpenedArticle && !articleWebView.url.isNullOrBlank()) {
              articleWebView.reload()
            }
          },
          onRetryZNews = {
            if (zNewsWebView.url.isNullOrBlank()) {
              zNewsWebView.loadUrl(UrlRouter.ZNEWS_HOME_URL)
            } else {
              zNewsWebView.reload()
            }
          },
          onRetryArticle = {
            if (articleWebView.url.isNullOrBlank() && articleState.url.isNotBlank()) {
              articleWebView.loadUrl(articleState.url)
            } else {
              articleWebView.reload()
            }
          },
          onExitApp = { finish() },
        )
      }
    }
  }

  override fun onResume() {
    super.onResume()
    if (::zNewsWebView.isInitialized) zNewsWebView.onResume()
    if (::articleWebView.isInitialized) articleWebView.onResume()
  }

  override fun onPause() {
    if (::zNewsWebView.isInitialized) zNewsWebView.onPause()
    if (::articleWebView.isInitialized) articleWebView.onPause()
    CookieManager.getInstance().flush()
    super.onPause()
  }

  override fun onDestroy() {
    destroyWebViewSafely(if (::zNewsWebView.isInitialized) zNewsWebView else null)
    destroyWebViewSafely(if (::articleWebView.isInitialized) articleWebView else null)
    super.onDestroy()
  }

  private fun destroyWebViewSafely(webView: WebView?) {
    if (webView == null) return
    (webView.parent as? ViewGroup)?.removeView(webView)
    webView.stopLoading()
    webView.destroy()
  }
}
