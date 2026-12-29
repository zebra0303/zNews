package kr.pe.zlog.znews

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kr.pe.zlog.znews.auth.MobileAuthHelper
import kr.pe.zlog.znews.network.NetworkMonitor
import kr.pe.zlog.znews.prefs.AppPreferences
import kr.pe.zlog.znews.routing.AppTab
import kr.pe.zlog.znews.routing.MobileAuthCallbackResult
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.ui.BottomBarScrollController
import kr.pe.zlog.znews.ui.ZNewsMobileApp
import kr.pe.zlog.znews.ui.theme.AppColorTheme
import kr.pe.zlog.znews.ui.theme.AppThemeMode
import kr.pe.zlog.znews.ui.theme.ZNewsTheme
import kr.pe.zlog.znews.webview.ScrollPositionTracker
import kr.pe.zlog.znews.webview.WebViewFactory
import kr.pe.zlog.znews.webview.WebViewPageState

class MainActivity : ComponentActivity() {

  private lateinit var preferences: AppPreferences
  private lateinit var networkMonitor: NetworkMonitor
  private val zNewsScrollTracker = ScrollPositionTracker()
  private val bottomBarScrollController = BottomBarScrollController()

  private var zNewsWebView by mutableStateOf<WebView?>(null)
  private var articleWebView by mutableStateOf<WebView?>(null)

  private var isOnline by mutableStateOf(true)
  private var currentTab by mutableStateOf(AppTab.ZNEWS)
  private var hasOpenedArticle by mutableStateOf(false)
  private var adBlockEnabled by mutableStateOf(AppPreferences.DEFAULT_AD_BLOCK_ENABLED)
  private var articleTextZoom by mutableIntStateOf(AppPreferences.DEFAULT_TEXT_ZOOM)
  private var colorTheme by mutableStateOf(AppColorTheme.DEFAULT)
  private var themeMode by mutableStateOf(AppThemeMode.DEFAULT)
  private var isBottomDockVisible by mutableStateOf(true)
  private var zNewsState by mutableStateOf(WebViewPageState(url = UrlRouter.ZNEWS_HOME_URL))
  private var articleState by mutableStateOf(WebViewPageState())
  private var pendingAuthNonce: String? = null
  private var awaitingExternalGoogleAuth: Boolean = false
  private var authFlowPaused: Boolean = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()

    pendingAuthNonce = savedInstanceState?.getString(KEY_PENDING_AUTH_NONCE)
    val restoredAwaitingAuth =
      savedInstanceState?.getBoolean(KEY_AWAITING_GOOGLE_AUTH, false) == true

    preferences = AppPreferences(this)
    adBlockEnabled = preferences.adBlockEnabled
    articleTextZoom = preferences.articleTextZoom
    colorTheme = preferences.colorTheme
    themeMode = preferences.themeMode

    isOnline = NetworkMonitor.isCurrentlyOnline(this)
    WebViewFactory.configureServiceWorkerSupport(isOnline)

    articleWebView = buildArticleWebView()
    val launchAuthAction = consumeAuthCallbackAction(intent)
    if (launchAuthAction != null) {
      awaitingExternalGoogleAuth = false
      authFlowPaused = false
    } else if (restoredAwaitingAuth) {
      awaitingExternalGoogleAuth = true
      authFlowPaused = true
    }

    when (launchAuthAction) {
      is AuthCallbackAction.PostExchange -> {
        zNewsWebView = buildZNewsWebView(initialUrl = null).also { webView ->
          webView.postUrl(
            UrlRouter.MOBILE_EXCHANGE_URL,
            UrlRouter.buildMobileExchangePostBody(launchAuthAction.code, launchAuthAction.nonce),
          )
        }
      }
      is AuthCallbackAction.LoadError -> {
        zNewsWebView = buildZNewsWebView(initialUrl = launchAuthAction.errorUrl)
      }
      null -> {
        zNewsWebView = buildZNewsWebView(initialUrl = UrlRouter.ZNEWS_HOME_URL)
      }
    }

    networkMonitor = NetworkMonitor(this).also { monitor ->
      monitor.register { online ->
        val recoveredFromOffline = !isOnline && online
        isOnline = online
        WebViewFactory.applyOfflineCacheMode(zNewsWebView, online)
        WebViewFactory.applyOfflineCacheMode(articleWebView, online)
        if (recoveredFromOffline) {
          if (zNewsState.errorMessage != null) {
            zNewsWebView?.reload()
          }
          if (currentTab == AppTab.ARTICLE_VIEWER && articleState.errorMessage != null) {
            articleWebView?.reload()
          }
        }
      }
    }

    setContent {
      val currentZNews = zNewsWebView
      val currentArticle = articleWebView
      if (currentZNews != null && currentArticle != null) {
        ZNewsTheme(colorTheme = colorTheme, themeMode = themeMode) {
          ZNewsMobileApp(
            currentTab = currentTab,
            zNewsWebView = currentZNews,
            articleWebView = currentArticle,
            zNewsState = zNewsState,
            articleState = articleState,
            hasOpenedArticle = hasOpenedArticle,
            adBlockEnabled = adBlockEnabled,
            articleTextZoom = articleTextZoom,
            isOnline = isOnline,
            isBottomDockVisible = isBottomDockVisible,
            onSelectTab = { tab -> selectTab(tab) },
            onToggleAdBlock = {
              val next = !adBlockEnabled
              adBlockEnabled = next
              preferences.adBlockEnabled = next
              if (hasOpenedArticle && !currentArticle.url.isNullOrBlank()) {
                currentArticle.reload()
              }
            },
            onChangeArticleTextZoom = { nextZoom ->
              val clamped = AppPreferences.clampTextZoom(nextZoom)
              articleTextZoom = clamped
              preferences.articleTextZoom = clamped
              currentArticle.settings.textZoom = clamped
            },
            onRetryZNews = {
              if (currentZNews.url.isNullOrBlank()) {
                currentZNews.loadUrl(UrlRouter.ZNEWS_HOME_URL)
              } else {
                currentZNews.reload()
              }
            },
            onRetryArticle = {
              if (currentArticle.url.isNullOrBlank() && articleState.url.isNotBlank()) {
                currentArticle.loadUrl(articleState.url)
              } else {
                currentArticle.reload()
              }
            },
            onExitApp = { finish() },
          )
        }
      }
    }
  }

  private fun buildZNewsWebView(initialUrl: String?): WebView {
    return WebViewFactory.createZNewsWebView(
      context = this,
      initialUrl = initialUrl,
      isOnline = { isOnline },
      onStateChanged = { nextState -> zNewsState = nextState },
      onOpenArticle = { articleUrl ->
        captureZNewsScrollPosition()
        hasOpenedArticle = true
        articleState = WebViewPageState(
          url = articleUrl,
          title = UrlRouter.extractDisplayHost(articleUrl),
          isLoading = true,
          progress = 10,
        )
        articleWebView?.apply {
          stopLoading()
          loadUrl(articleUrl)
        }
        currentTab = AppTab.ARTICLE_VIEWER
        showBottomDockAfterTransition()
      },
      onStartGoogleAuth = { startUrl -> launchGoogleAuth(startUrl) },
      onThemeSynced = { rawColorTheme, rawThemeMode ->
        applySyncedWebTheme(rawColorTheme, rawThemeMode)
      },
      onScrollChanged = { scrollY, oldScrollY ->
        if (currentTab == AppTab.ZNEWS) {
          handleActiveWebViewScroll(scrollY, oldScrollY)
        }
      },
      onPageNavigationStarted = {
        if (currentTab == AppTab.ZNEWS) {
          showBottomDockAfterTransition()
        }
      },
      onRenderProcessGone = { recreateZNewsWebView() },
    )
  }

  private fun applySyncedWebTheme(rawColorTheme: String?, rawThemeMode: String?) {
    val parsedColor = AppColorTheme.fromIdOrNull(rawColorTheme)
    if (parsedColor != null && parsedColor != colorTheme) {
      colorTheme = parsedColor
      preferences.colorTheme = parsedColor
    }
    val parsedMode = AppThemeMode.fromIdOrNull(rawThemeMode)
    if (parsedMode != null && parsedMode != themeMode) {
      themeMode = parsedMode
      preferences.themeMode = parsedMode
    }
  }

  private fun handleActiveWebViewScroll(scrollY: Int, oldScrollY: Int) {
    val nextVisible = bottomBarScrollController.onScrollChanged(
      scrollY = scrollY,
      oldScrollY = oldScrollY,
      nowElapsedMs = SystemClock.elapsedRealtime(),
    )
    if (isBottomDockVisible != nextVisible) {
      isBottomDockVisible = nextVisible
    }
  }

  private fun showBottomDockAfterTransition() {
    isBottomDockVisible = bottomBarScrollController.resetAndShow(SystemClock.elapsedRealtime())
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    pendingAuthNonce?.let { outState.putString(KEY_PENDING_AUTH_NONCE, it) }
    outState.putBoolean(KEY_AWAITING_GOOGLE_AUTH, awaitingExternalGoogleAuth)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val action = consumeAuthCallbackAction(intent) ?: return
    awaitingExternalGoogleAuth = false
    authFlowPaused = false
    currentTab = AppTab.ZNEWS
    val webView = zNewsWebView ?: return
    webView.onResume()
    webView.stopLoading()
    when (action) {
      is AuthCallbackAction.PostExchange -> {
        webView.postUrl(
          UrlRouter.MOBILE_EXCHANGE_URL,
          UrlRouter.buildMobileExchangePostBody(action.code, action.nonce),
        )
      }
      is AuthCallbackAction.LoadError -> {
        webView.loadUrl(action.errorUrl)
      }
    }
  }

  private fun launchGoogleAuth(rawStartUrl: String) {
    val noncePair = MobileAuthHelper.generateNoncePair()
    pendingAuthNonce = noncePair.verifier
    preferences.savePendingAuthNonce(noncePair.verifier)
    awaitingExternalGoogleAuth = true
    authFlowPaused = false
    val authUrl = UrlRouter.buildAndroidGoogleAuthUrl(rawStartUrl, noncePair.challenge)
    if (!MobileAuthHelper.launchCustomTab(this, authUrl, themeMode)) {
      pendingAuthNonce = null
      preferences.clearPendingAuthNonce()
      awaitingExternalGoogleAuth = false
      authFlowPaused = false
      zNewsWebView?.loadUrl(UrlRouter.buildLoginErrorUrl("google_failed"))
    }
  }

  private fun consumeAuthCallbackAction(incomingIntent: Intent?): AuthCallbackAction? {
    val result = UrlRouter.parseAuthCallbackUri(incomingIntent?.dataString) ?: return null
    incomingIntent?.data = null

    return when (result) {
      is MobileAuthCallbackResult.Success -> {
        val nonce =
          pendingAuthNonce?.takeIf { it.isNotBlank() } ?: preferences.consumePendingAuthNonce()
        pendingAuthNonce = null
        preferences.clearPendingAuthNonce()
        if (nonce.isNullOrBlank()) {
          AuthCallbackAction.LoadError(UrlRouter.buildLoginErrorUrl("google_state_invalid"))
        } else {
          AuthCallbackAction.PostExchange(code = result.code, nonce = nonce)
        }
      }
      is MobileAuthCallbackResult.Failure -> {
        pendingAuthNonce = null
        preferences.clearPendingAuthNonce()
        AuthCallbackAction.LoadError(UrlRouter.buildLoginErrorUrl(result.error))
      }
    }
  }

  private sealed class AuthCallbackAction {
    data class PostExchange(val code: String, val nonce: String) : AuthCallbackAction()
    data class LoadError(val errorUrl: String) : AuthCallbackAction()
  }

  companion object {
    private const val KEY_PENDING_AUTH_NONCE = "pending_auth_nonce"
    private const val KEY_AWAITING_GOOGLE_AUTH = "awaiting_google_auth"
  }

  private fun buildArticleWebView(): WebView {
    return WebViewFactory.createArticleWebView(
      context = this,
      initialTextZoom = articleTextZoom,
      isOnline = { isOnline },
      onStateChanged = { nextState -> articleState = nextState },
      isAdBlockEnabled = { adBlockEnabled },
      onScrollChanged = { scrollY, oldScrollY ->
        if (currentTab == AppTab.ARTICLE_VIEWER) {
          handleActiveWebViewScroll(scrollY, oldScrollY)
        }
      },
      onPageNavigationStarted = {
        if (currentTab == AppTab.ARTICLE_VIEWER) {
          showBottomDockAfterTransition()
        }
      },
      onRenderProcessGone = { recreateArticleWebView() },
    )
  }

  private fun selectTab(nextTab: AppTab) {
    if (nextTab == currentTab) return
    if (currentTab == AppTab.ZNEWS && nextTab == AppTab.ARTICLE_VIEWER) {
      captureZNewsScrollPosition()
    }
    currentTab = nextTab
    showBottomDockAfterTransition()
    if (nextTab == AppTab.ZNEWS) {
      restoreZNewsScrollPosition()
    }
  }

  private fun captureZNewsScrollPosition() {
    val webView = zNewsWebView ?: return
    val generation = zNewsScrollTracker.capture(webView.scrollY)
    webView.evaluateJavascript(ScrollPositionTracker.CAPTURE_AND_BLUR_JS) { rawResult ->
      zNewsScrollTracker.recordJsScrollY(generation, rawResult)
    }
  }

  private fun restoreZNewsScrollPosition() {
    val webView = zNewsWebView ?: return
    if (!zNewsScrollTracker.hasSavedPosition()) return
    val nativeFallbackY = zNewsScrollTracker.savedNativeScrollY()
    val restoreJs = zNewsScrollTracker.buildRestoreJs()

    webView.post {
      if (currentTab != AppTab.ZNEWS) return@post
      if (nativeFallbackY != null) {
        webView.scrollTo(webView.scrollX, nativeFallbackY)
      }
      val js = zNewsScrollTracker.buildRestoreJs() ?: restoreJs
      if (js != null) {
        webView.evaluateJavascript(js, null)
      }
    }
  }

  private fun recreateZNewsWebView() {
    if (isFinishing || isDestroyed) return
    zNewsScrollTracker.clear()
    val targetUrl = zNewsState.url.ifBlank { UrlRouter.ZNEWS_HOME_URL }
    destroyWebViewSafely(zNewsWebView)
    zNewsWebView = buildZNewsWebView(targetUrl)
  }

  private fun recreateArticleWebView() {
    if (isFinishing || isDestroyed) return
    val targetUrl = articleState.url
    destroyWebViewSafely(articleWebView)
    val recreated = buildArticleWebView()
    articleWebView = recreated
    if (hasOpenedArticle && targetUrl.isNotBlank()) {
      recreated.loadUrl(targetUrl)
    }
  }

  override fun onResume() {
    super.onResume()
    zNewsWebView?.onResume()
    articleWebView?.onResume()

    // Fallback when the Custom Tab closes without delivering `znews://auth/callback`
    // (e.g. browser blocked custom-scheme redirect and the user tapped Close/Back).
    if (awaitingExternalGoogleAuth && authFlowPaused) {
      awaitingExternalGoogleAuth = false
      authFlowPaused = false
      val nonce =
        pendingAuthNonce?.takeIf { it.isNotBlank() } ?: preferences.consumePendingAuthNonce()
      pendingAuthNonce = null
      preferences.clearPendingAuthNonce()
      if (!nonce.isNullOrBlank()) {
        currentTab = AppTab.ZNEWS
        zNewsWebView?.apply {
          stopLoading()
          postUrl(
            UrlRouter.MOBILE_EXCHANGE_URL,
            UrlRouter.buildMobileResumePostBody(nonce),
          )
        }
      }
    }
  }

  override fun onPause() {
    if (awaitingExternalGoogleAuth) {
      authFlowPaused = true
    }
    zNewsWebView?.onPause()
    articleWebView?.onPause()
    CookieManager.getInstance().flush()
    super.onPause()
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= TRIM_MEMORY_BACKGROUND) {
      zNewsWebView?.clearCache(false)
      articleWebView?.clearCache(false)
    }
  }

  override fun onDestroy() {
    if (::networkMonitor.isInitialized) {
      networkMonitor.unregister()
    }
    destroyWebViewSafely(zNewsWebView)
    destroyWebViewSafely(articleWebView)
    zNewsWebView = null
    articleWebView = null
    super.onDestroy()
  }

  private fun destroyWebViewSafely(webView: WebView?) {
    if (webView == null) return
    (webView.parent as? ViewGroup)?.removeView(webView)
    webView.stopLoading()
    webView.webChromeClient = null
    webView.webViewClient = WebViewClient()
    webView.destroy()
  }
}
