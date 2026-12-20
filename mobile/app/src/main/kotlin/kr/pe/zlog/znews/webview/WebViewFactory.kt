package kr.pe.zlog.znews.webview

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicInteger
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

  fun createZNewsWebView(
    context: Context,
    onStateChanged: (WebViewPageState) -> Unit,
    onOpenArticle: (String) -> Unit,
  ): WebView {
    val webView = WebView(context)
    configureBaseSettings(webView, enableThirdPartyCookies = false)

    attachCommonClients(
      context = context,
      webView = webView,
      initialState = WebViewPageState(url = UrlRouter.ZNEWS_HOME_URL),
      fallbackErrorMessage = "네트워크 연결을 확인해 주세요.",
      onStateChanged = onStateChanged,
      onOverrideUrl = { targetUrl -> handleZNewsNavigation(context, targetUrl, onOpenArticle) },
      onPopupUrl = { popupUrl ->
        when (UrlRouter.routeFromZNews(popupUrl)) {
          ZNewsRoute.KEEP_IN_ZNEWS -> webView.loadUrl(popupUrl)
          ZNewsRoute.OPEN_IN_ARTICLE_VIEWER -> onOpenArticle(popupUrl)
          ZNewsRoute.OPEN_EXTERNAL_INTENT -> launchExternalIntent(context, popupUrl)
          ZNewsRoute.BLOCK -> Unit
        }
      },
    )

    webView.loadUrl(UrlRouter.ZNEWS_HOME_URL)
    return webView
  }

  fun createArticleWebView(
    context: Context,
    onStateChanged: (WebViewPageState) -> Unit,
    isAdBlockEnabled: () -> Boolean = { true },
  ): WebView {
    val webView = WebView(context)
    configureBaseSettings(webView, enableThirdPartyCookies = true)

    attachCommonClients(
      context = context,
      webView = webView,
      initialState = WebViewPageState(),
      fallbackErrorMessage = "기사를 불러올 수 없습니다.",
      onStateChanged = onStateChanged,
      isAdBlockEnabled = isAdBlockEnabled,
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
      onPopupUrl = { popupUrl ->
        when (UrlRouter.routeFromArticleViewer(popupUrl)) {
          ArticleRoute.KEEP_IN_ARTICLE_VIEWER -> webView.loadUrl(popupUrl)
          ArticleRoute.OPEN_EXTERNAL_INTENT -> launchExternalIntent(context, popupUrl)
          ArticleRoute.BLOCK -> Unit
        }
      },
    )

    return webView
  }

  private fun attachCommonClients(
    context: Context,
    webView: WebView,
    initialState: WebViewPageState,
    fallbackErrorMessage: String,
    onStateChanged: (WebViewPageState) -> Unit,
    isAdBlockEnabled: () -> Boolean = { false },
    onOverrideUrl: (String) -> Boolean,
    onPopupUrl: (String) -> Unit,
  ) {
    var state = initialState
    val blockedCounter = AtomicInteger(0)

    fun publish(transform: (WebViewPageState) -> WebViewPageState) {
      state = transform(state).copy(
        canGoBack = webView.canGoBack(),
        canGoForward = webView.canGoForward(),
      )
      onStateChanged(state)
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
          val count = blockedCounter.incrementAndGet()
          view?.post { publish { it.copy(blockedAdCount = count) } }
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
        blockedCounter.set(0)
        publish {
          it.copy(
            url = url ?: it.url,
            isLoading = true,
            blockedAdCount = 0,
            errorMessage = null,
          )
        }
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        if (isAdBlockEnabled()) {
          view?.evaluateJavascript(AdBlockEngine.COSMETIC_CLEANUP_JS, null)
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
        if (request?.isForMainFrame == true) {
          publish {
            it.copy(
              isLoading = false,
              errorMessage = error?.description?.toString()?.takeIf { d -> d.isNotBlank() }
                ?: fallbackErrorMessage,
            )
          }
        }
      }
    }

    webView.webChromeClient = object : WebChromeClient() {
      override fun onProgressChanged(view: WebView?, newProgress: Int) {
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
        return interceptNewWindow(context, resultMsg, onPopupUrl)
      }
    }
  }

  private fun handleZNewsNavigation(
    context: Context,
    targetUrl: String,
    onOpenArticle: (String) -> Unit,
  ): Boolean {
    return when (UrlRouter.routeFromZNews(targetUrl)) {
      ZNewsRoute.KEEP_IN_ZNEWS -> false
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
    val transientWebView = WebView(context)

    fun disposeTransient() {
      if (destroyed) return
      destroyed = true
      transientWebView.stopLoading()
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
  private fun configureBaseSettings(webView: WebView, enableThirdPartyCookies: Boolean) {
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      setSupportMultipleWindows(true)
      javaScriptCanOpenWindowsAutomatically = true
      loadWithOverviewMode = true
      useWideViewPort = true
      builtInZoomControls = true
      displayZoomControls = false
      allowFileAccess = false
      allowContentAccess = false
      safeBrowsingEnabled = true
      mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
    }
    CookieManager.getInstance().apply {
      setAcceptCookie(true)
      setAcceptThirdPartyCookies(webView, enableThirdPartyCookies)
    }
  }

  fun launchExternalIntent(context: Context, rawUrl: String) {
    try {
      val intent = if (rawUrl.startsWith("intent:", ignoreCase = true)) {
        Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME).apply {
          // Mitigate intent redirection to private/internal components
          addCategory(Intent.CATEGORY_BROWSABLE)
          component = null
          selector = null
        }
      } else {
        Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl))
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
      // No external app handles this scheme; fail silently.
    } catch (_: Exception) {
      // Ignore malformed intent URIs.
    }
  }
}
