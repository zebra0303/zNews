package kr.pe.zlog.znews.webview

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.Message
import androidx.core.net.toUri
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerController
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicInteger
import kr.pe.zlog.znews.network.NetworkMonitor
import kr.pe.zlog.znews.routing.ArticleRoute
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.routing.ZNewsRoute

data class WebViewPageState(
  val url: String = "",
  val title: String = "",
  val progress: Int = 0,
  val isLoading: Boolean = false,
  val canGoBack: Boolean = false,
  val canGoForward: Boolean = false,
  val blockedAdCount: Int = 0,
  val errorMessage: String? = null,
)

object WebViewFactory {

  private const val TRANSIENT_POPUP_TIMEOUT_MS = 5_000L
  private const val EARLY_COSMETIC_PROGRESS = 35
  private const val THEME_BRIDGE_NAME = "zNewsAndroid"
  private const val SYNC_THEME_FROM_DOM_JS =
    "(function(){try{var d=document.documentElement.dataset;return (d.colorTheme||'')+'|'+(d.themeMode||'');}catch(e){return '';}})();"

  internal fun parseSyncedThemeResult(rawJsResult: String?): Pair<String?, String?>? {
    val cleaned = rawJsResult?.trim()?.trim('"') ?: return null
    if (cleaned.isEmpty() || cleaned == "null" || cleaned == "undefined") return null
    val parts = cleaned.split('|', limit = 2)
    if (parts.size != 2) return null
    val color = parts[0].trim().takeIf { it.isNotEmpty() }
    val mode = parts[1].trim().takeIf { it.isNotEmpty() }
    return if (color != null || mode != null) Pair(color, mode) else null
  }

  private class ZNewsThemeJsBridge(
    private val mainHandler: Handler,
    private val onThemeSynced: (colorThemeId: String?, themeModeId: String?) -> Unit,
  ) {
    @JavascriptInterface
    fun onThemeChanged(colorTheme: String?, themeMode: String?) {
      val safeColor = colorTheme?.trim()?.take(32)
      val safeMode = themeMode?.trim()?.take(32)
      mainHandler.post {
        onThemeSynced(safeColor, safeMode)
      }
    }
  }

  fun configureServiceWorkerSupport(isOnline: Boolean) {
    try {
      ServiceWorkerController.getInstance().serviceWorkerWebSettings.apply {
        allowContentAccess = false
        allowFileAccess = false
        cacheMode = NetworkMonitor.resolveWebViewCacheMode(isOnline)
      }
    } catch (_: Exception) {
      // Ignore on devices with restricted or missing WebView ServiceWorker implementation.
    }
  }

  fun applyOfflineCacheMode(webView: WebView?, isOnline: Boolean) {
    webView?.settings?.cacheMode = NetworkMonitor.resolveWebViewCacheMode(isOnline)
    configureServiceWorkerSupport(isOnline)
  }

  fun createZNewsWebView(
    context: Context,
    initialUrl: String? = UrlRouter.ZNEWS_HOME_URL,
    isOnline: () -> Boolean = { true },
    onStateChanged: (WebViewPageState) -> Unit,
    onOpenArticle: (String) -> Unit,
    onStartGoogleAuth: (String) -> Unit = {},
    onThemeSynced: (colorThemeId: String?, themeModeId: String?) -> Unit = { _, _ -> },
    onScrollChanged: (scrollY: Int, oldScrollY: Int) -> Unit = { _, _ -> },
    onPageNavigationStarted: () -> Unit = {},
    onRenderProcessGone: () -> Unit = {},
  ): WebView {
    val webView = WebView(context)
    val mainHandler = Handler(Looper.getMainLooper())
    configureBaseSettings(
      webView = webView,
      enableThirdPartyCookies = false,
      allowMixedContent = false,
      isOnline = isOnline(),
    )

    // Exposed ONLY on trusted first-party zNewsWebView (external URLs are routed to articleWebView).
    webView.addJavascriptInterface(ZNewsThemeJsBridge(mainHandler, onThemeSynced), THEME_BRIDGE_NAME)
    webView.setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
      onScrollChanged(scrollY, oldScrollY)
    }

    attachCommonClients(
      context = context,
      webView = webView,
      initialState = WebViewPageState(url = initialUrl ?: UrlRouter.ZNEWS_HOME_URL),
      fallbackErrorMessage = "네트워크 연결을 확인해 주세요.",
      onStateChanged = onStateChanged,
      isOnline = isOnline,
      flushCookiesOnZNewsFinish = true,
      onZNewsPageFinished = { view ->
        view.evaluateJavascript(SYNC_THEME_FROM_DOM_JS) { raw ->
          val parsed = parseSyncedThemeResult(raw)
          if (parsed != null) {
            onThemeSynced(parsed.first, parsed.second)
          }
        }
      },
      onPageNavigationStarted = onPageNavigationStarted,
      onOverrideUrl = { targetUrl ->
        handleZNewsNavigation(context, targetUrl, onOpenArticle, onStartGoogleAuth)
      },
      onPopupUrl = { popupUrl, _ ->
        when (UrlRouter.routeFromZNews(popupUrl)) {
          ZNewsRoute.KEEP_IN_ZNEWS -> webView.loadUrl(popupUrl)
          ZNewsRoute.OPEN_GOOGLE_AUTH -> onStartGoogleAuth(popupUrl)
          ZNewsRoute.OPEN_IN_ARTICLE_VIEWER -> onOpenArticle(popupUrl)
          ZNewsRoute.OPEN_EXTERNAL_INTENT -> launchExternalIntent(context, popupUrl)
          ZNewsRoute.BLOCK -> Unit
        }
      },
      onRenderProcessGone = onRenderProcessGone,
    )

    if (!initialUrl.isNullOrBlank()) {
      webView.loadUrl(initialUrl)
    }
    return webView
  }

  fun createArticleWebView(
    context: Context,
    initialTextZoom: Int = 100,
    isOnline: () -> Boolean = { true },
    onStateChanged: (WebViewPageState) -> Unit,
    isAdBlockEnabled: () -> Boolean = { true },
    onScrollChanged: (scrollY: Int, oldScrollY: Int) -> Unit = { _, _ -> },
    onPageNavigationStarted: () -> Unit = {},
    onRenderProcessGone: () -> Unit = {},
  ): WebView {
    val webView = WebView(context)
    configureBaseSettings(
      webView = webView,
      enableThirdPartyCookies = true,
      allowMixedContent = true,
      isOnline = isOnline(),
    )
    webView.settings.textZoom = initialTextZoom
    webView.setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
      onScrollChanged(scrollY, oldScrollY)
    }

    attachCommonClients(
      context = context,
      webView = webView,
      initialState = WebViewPageState(),
      fallbackErrorMessage = "기사를 불러올 수 없습니다.",
      onStateChanged = onStateChanged,
      isOnline = isOnline,
      isAdBlockEnabled = isAdBlockEnabled,
      blockUnsolicitedPopups = true,
      onPageNavigationStarted = onPageNavigationStarted,
      onOverrideUrl = { targetUrl ->
        when (UrlRouter.routeFromArticleViewer(targetUrl)) {
          ArticleRoute.KEEP_IN_ARTICLE_VIEWER -> false
          ArticleRoute.OPEN_EXTERNAL_INTENT -> {
            launchExternalIntent(context, targetUrl)
            true
          }
          ArticleRoute.BLOCK -> true
        }
      },
      onPopupUrl = { popupUrl, recordBlockedAd ->
        if (AdBlockEngine.shouldBlockPopup(popupUrl, isUserGesture = true, adBlockEnabled = isAdBlockEnabled())) {
          recordBlockedAd()
        } else {
          when (UrlRouter.routeFromArticleViewer(popupUrl)) {
            ArticleRoute.KEEP_IN_ARTICLE_VIEWER -> webView.loadUrl(popupUrl)
            ArticleRoute.OPEN_EXTERNAL_INTENT -> launchExternalIntent(context, popupUrl)
            ArticleRoute.BLOCK -> Unit
          }
        }
      },
      onRenderProcessGone = onRenderProcessGone,
    )

    return webView
  }

  private fun attachCommonClients(
    context: Context,
    webView: WebView,
    initialState: WebViewPageState,
    fallbackErrorMessage: String,
    onStateChanged: (WebViewPageState) -> Unit,
    isOnline: () -> Boolean = { true },
    isAdBlockEnabled: () -> Boolean = { false },
    blockUnsolicitedPopups: Boolean = false,
    flushCookiesOnZNewsFinish: Boolean = false,
    onZNewsPageFinished: ((WebView) -> Unit)? = null,
    onPageNavigationStarted: () -> Unit = {},
    onOverrideUrl: (String) -> Boolean,
    onPopupUrl: (popupUrl: String, recordBlockedAd: () -> Unit) -> Unit,
    onRenderProcessGone: () -> Unit,
  ) {
    val mainHandler = Handler(Looper.getMainLooper())
    var state = initialState
    val blockedCounter = AtomicInteger(0)
    val pageGeneration = AtomicInteger(0)
    var cosmeticInjectedGeneration = -1

    fun publish(transform: (WebViewPageState) -> WebViewPageState) {
      state = transform(state).copy(
        canGoBack = webView.canGoBack(),
        canGoForward = webView.canGoForward(),
      )
      onStateChanged(state)
    }

    fun recordBlockedAdForGeneration(generation: Int) {
      val count = blockedCounter.incrementAndGet()
      mainHandler.post {
        if (pageGeneration.get() == generation) {
          publish { it.copy(blockedAdCount = count) }
        }
      }
    }

    webView.webViewClient = object : WebViewClient() {
      override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?,
      ): WebResourceResponse? {
        if (!isAdBlockEnabled() || request == null || request.isForMainFrame) {
          return super.shouldInterceptRequest(view, request)
        }
        val reqUrl = request.url?.toString().orEmpty()
        if (AdBlockEngine.shouldBlockUrl(reqUrl)) {
          val gen = pageGeneration.get()
          recordBlockedAdForGeneration(gen)
          return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
        }
        return super.shouldInterceptRequest(view, request)
      }

      override fun shouldOverrideUrlLoading(
        view: WebView?,
        request: WebResourceRequest?,
      ): Boolean {
        val targetUrl = request?.url?.toString() ?: return true
        return onOverrideUrl(targetUrl)
      }

      override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
        pageGeneration.incrementAndGet()
        blockedCounter.set(0)
        cosmeticInjectedGeneration = -1
        onPageNavigationStarted()
        publish { current ->
          val nextUrl = url ?: current.url
          val nextTitle = if (!url.isNullOrBlank() && url != current.url) {
            UrlRouter.extractDisplayHost(url)
          } else {
            current.title
          }
          current.copy(
            url = nextUrl,
            title = nextTitle,
            isLoading = true,
            blockedAdCount = 0,
            errorMessage = null,
          )
        }
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        if (isAdBlockEnabled()) {
          cosmeticInjectedGeneration = pageGeneration.get()
          view?.evaluateJavascript(AdBlockEngine.COSMETIC_CLEANUP_JS, null)
        }
        if (flushCookiesOnZNewsFinish && UrlRouter.extractDisplayHost(url) == UrlRouter.ZNEWS_HOST) {
          CookieManager.getInstance().flush()
          if (view != null) {
            onZNewsPageFinished?.invoke(view)
          }
        }
        publish {
          it.copy(
            url = url ?: it.url,
            title = view?.title?.takeIf { t -> t.isNotBlank() } ?: it.title,
            isLoading = false,
            progress = 100,
          )
        }
      }

      override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: WebResourceError?,
      ) {
        if (request?.isForMainFrame != true) return
        val errorCode = error?.errorCode ?: -1
        val description = error?.description?.toString()
        if (WebViewErrorMapper.shouldIgnoreError(errorCode, description)) {
          return
        }
        val friendlyMessage = if (!isOnline()) {
          "오프라인 상태이며 저장된 페이지가 없습니다. 온라인에서 한 번 접속하거나 zNews 오프라인 저장함을 이용해 주세요."
        } else {
          WebViewErrorMapper.mapErrorMessage(
            errorCode = errorCode,
            description = description,
            fallbackMessage = fallbackErrorMessage,
          )
        }
        publish {
          it.copy(
            isLoading = false,
            errorMessage = friendlyMessage,
          )
        }
      }

      override fun onRenderProcessGone(
        view: WebView?,
        detail: RenderProcessGoneDetail?,
      ): Boolean {
        mainHandler.post { onRenderProcessGone() }
        return true
      }
    }

    webView.webChromeClient = object : WebChromeClient() {
      override fun onProgressChanged(view: WebView?, newProgress: Int) {
        val currentGen = pageGeneration.get()
        if (
          isAdBlockEnabled() &&
          newProgress >= EARLY_COSMETIC_PROGRESS &&
          cosmeticInjectedGeneration != currentGen
        ) {
          cosmeticInjectedGeneration = currentGen
          view?.evaluateJavascript(AdBlockEngine.COSMETIC_CLEANUP_JS, null)
        }
        publish { it.copy(progress = newProgress, isLoading = newProgress in 1..99) }
      }

      override fun onReceivedTitle(view: WebView?, title: String?) {
        if (!title.isNullOrBlank()) {
          publish { it.copy(title = title) }
        }
      }

      override fun onCreateWindow(
        view: WebView?,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message?,
      ): Boolean {
        val currentGen = pageGeneration.get()
        if (
          blockUnsolicitedPopups &&
          AdBlockEngine.shouldBlockPopup(
            popupUrl = null,
            isUserGesture = isUserGesture,
            adBlockEnabled = isAdBlockEnabled(),
          )
        ) {
          recordBlockedAdForGeneration(currentGen)
          return false
        }
        return interceptNewWindow(context, resultMsg) { popupUrl ->
          onPopupUrl(popupUrl) { recordBlockedAdForGeneration(currentGen) }
        }
      }
    }
  }

  private fun handleZNewsNavigation(
    context: Context,
    targetUrl: String,
    onOpenArticle: (String) -> Unit,
    onStartGoogleAuth: (String) -> Unit,
  ): Boolean {
    return when (UrlRouter.routeFromZNews(targetUrl)) {
      ZNewsRoute.KEEP_IN_ZNEWS -> false
      ZNewsRoute.OPEN_GOOGLE_AUTH -> {
        onStartGoogleAuth(targetUrl)
        true
      }
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER -> {
        onOpenArticle(targetUrl)
        true
      }
      ZNewsRoute.OPEN_EXTERNAL_INTENT -> {
        launchExternalIntent(context, targetUrl)
        true
      }
      ZNewsRoute.BLOCK -> true
    }
  }

  private fun interceptNewWindow(
    context: Context,
    resultMsg: Message?,
    onUrlCaptured: (String) -> Unit,
  ): Boolean {
    val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
    val mainHandler = Handler(Looper.getMainLooper())
    var handled = false
    var destroyed = false
    val transientWebView = WebView(context).apply {
      settings.allowFileAccess = false
      settings.allowContentAccess = false
      settings.safeBrowsingEnabled = true
    }

    fun disposeTransient() {
      if (destroyed) return
      destroyed = true
      transientWebView.stopLoading()
      transientWebView.webViewClient = WebViewClient()
      transientWebView.destroy()
    }

    val timeoutCleanup = Runnable { disposeTransient() }
    mainHandler.postDelayed(timeoutCleanup, TRANSIENT_POPUP_TIMEOUT_MS)

    transientWebView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(
        view: WebView?,
        request: WebResourceRequest?,
      ): Boolean {
        val url = request?.url?.toString()
        if (!handled && !url.isNullOrBlank()) {
          handled = true
          onUrlCaptured(url)
        }
        mainHandler.removeCallbacks(timeoutCleanup)
        disposeTransient()
        return true
      }

      override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
        if (!handled && !url.isNullOrBlank() && url != "about:blank") {
          handled = true
          onUrlCaptured(url)
          mainHandler.removeCallbacks(timeoutCleanup)
          disposeTransient()
        }
      }
    }
    transport.webView = transientWebView
    resultMsg.sendToTarget()
    return true
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun configureBaseSettings(
    webView: WebView,
    enableThirdPartyCookies: Boolean,
    allowMixedContent: Boolean,
    isOnline: Boolean,
  ) {
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      cacheMode = NetworkMonitor.resolveWebViewCacheMode(isOnline)
      setSupportMultipleWindows(true)
      javaScriptCanOpenWindowsAutomatically = true
      loadWithOverviewMode = true
      useWideViewPort = true
      builtInZoomControls = true
      displayZoomControls = false
      allowFileAccess = false
      allowContentAccess = false
      safeBrowsingEnabled = true
      mixedContentMode = if (allowMixedContent) {
        WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
      } else {
        WebSettings.MIXED_CONTENT_NEVER_ALLOW
      }
    }
    CookieManager.getInstance().apply {
      setAcceptCookie(true)
      setAcceptThirdPartyCookies(webView, enableThirdPartyCookies)
    }
  }

  fun launchExternalIntent(context: Context, rawUrl: String): Boolean {
    return try {
      val intent = if (rawUrl.startsWith("intent:", ignoreCase = true)) {
        Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME).apply {
          // Mitigate intent redirection to private/internal components
          addCategory(Intent.CATEGORY_BROWSABLE)
          component = null
          selector = null
        }
      } else {
        Intent(Intent.ACTION_VIEW, rawUrl.toUri())
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: Exception) {
      false
    }
  }
}
