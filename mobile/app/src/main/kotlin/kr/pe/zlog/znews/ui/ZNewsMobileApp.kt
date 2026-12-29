package kr.pe.zlog.znews.ui

import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.WifiOff
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import kr.pe.zlog.znews.prefs.AppPreferences
import kr.pe.zlog.znews.routing.AppTab
import kr.pe.zlog.znews.routing.BackAction
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.ui.components.CompactBottomDock
import kr.pe.zlog.znews.ui.components.EmptyArticleState
import kr.pe.zlog.znews.ui.components.ErrorOverlay
import kr.pe.zlog.znews.webview.WebViewPageState

private const val DOUBLE_BACK_EXIT_WINDOW_MS = 2_000L
private const val ZNEWS_RETURN_SCROLL_TOP_GUARD_MS = 350L

@Composable
fun ZNewsMobileApp(
  currentTab: AppTab,
  zNewsWebView: WebView,
  articleWebView: WebView,
  zNewsState: WebViewPageState,
  articleState: WebViewPageState,
  hasOpenedArticle: Boolean,
  adBlockEnabled: Boolean,
  articleTextZoom: Int,
  isOnline: Boolean = true,
  isBottomDockVisible: Boolean = true,
  onSelectTab: (AppTab) -> Unit,
  onToggleAdBlock: () -> Unit,
  onChangeArticleTextZoom: (Int) -> Unit,
  onRetryZNews: () -> Unit,
  onRetryArticle: () -> Unit,
  onExitApp: () -> Unit,
) {
  val context = LocalContext.current
  var isImmersiveArticle by remember { mutableStateOf(false) }
  var lastBackPressAt by remember { mutableLongStateOf(0L) }
  var lastSwitchedToZNewsAt by remember { mutableLongStateOf(0L) }

  val forceShowDock =
    (currentTab == AppTab.ZNEWS && zNewsState.errorMessage != null) ||
      (currentTab == AppTab.ARTICLE_VIEWER &&
        (!hasOpenedArticle || articleState.errorMessage != null))
  val showBottomDock = when {
    currentTab == AppTab.ARTICLE_VIEWER && isImmersiveArticle && hasOpenedArticle -> false
    forceShowDock -> true
    else -> isBottomDockVisible
  }

  BackHandler(enabled = true) {
    if (currentTab == AppTab.ARTICLE_VIEWER && isImmersiveArticle) {
      isImmersiveArticle = false
      return@BackHandler
    }
    when (
      UrlRouter.resolveBackAction(
        currentTab = currentTab,
        zNewsCanGoBack = zNewsWebView.canGoBack(),
        articleCanGoBack = articleWebView.canGoBack(),
      )
    ) {
      BackAction.GO_BACK_ARTICLE -> articleWebView.goBack()
      BackAction.SWITCH_TO_ZNEWS -> onSelectTab(AppTab.ZNEWS)
      BackAction.GO_BACK_ZNEWS -> zNewsWebView.goBack()
      BackAction.EXIT_APP -> {
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressAt <= DOUBLE_BACK_EXIT_WINDOW_MS) {
          onExitApp()
        } else {
          lastBackPressAt = now
          Toast.makeText(context, "뒤로 버튼을 한 번 더 누르면 종료됩니다", Toast.LENGTH_SHORT).show()
        }
      }
    }
  }

  val articleBarActions = remember(
    articleWebView,
    articleState.url,
    articleState.title,
    articleTextZoom,
    onSelectTab,
    onToggleAdBlock,
    onChangeArticleTextZoom,
  ) {
    ArticleBarActions(
      onNavigateBackOrFeed = {
        if (articleWebView.canGoBack()) {
          articleWebView.goBack()
        } else {
          isImmersiveArticle = false
          onSelectTab(AppTab.ZNEWS)
        }
      },
      onForward = { if (articleWebView.canGoForward()) articleWebView.goForward() },
      onReload = { articleWebView.reload() },
      onZoomIn = { onChangeArticleTextZoom(articleTextZoom + AppPreferences.TEXT_ZOOM_STEP) },
      onZoomOut = { onChangeArticleTextZoom(articleTextZoom - AppPreferences.TEXT_ZOOM_STEP) },
      onResetZoom = { onChangeArticleTextZoom(AppPreferences.DEFAULT_TEXT_ZOOM) },
      onToggleImmersive = { isImmersiveArticle = !isImmersiveArticle },
      onToggleAdBlock = onToggleAdBlock,
      onCopyUrl = { ArticleActions.copyUrl(context, articleState.url) },
      onShare = { ArticleActions.shareArticle(context, articleState.title, articleState.url) },
      onOpenExternal = { ArticleActions.openExternal(context, articleState.url) },
    )
  }

  Scaffold(
    modifier = Modifier.fillMaxSize(),
    containerColor = MaterialTheme.colorScheme.background,
    contentWindowInsets = WindowInsets(0, 0, 0, 0),
  ) { innerPadding ->
    Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(innerPadding)
        .consumeWindowInsets(innerPadding)
        .imePadding(),
    ) {
      // Persistent WebView 1: zNews feed & /admin.
      // Keep View.INVISIBLE (never View.GONE) and keep ArticleTopBar outside Scaffold.topBar
      // so zNewsWebView never collapses to 0x0 or changes viewport height across tab switches.
      Box(
        modifier = Modifier
          .fillMaxSize()
          .zIndex(if (currentTab == AppTab.ZNEWS) 1f else 0f)
          .windowInsetsPadding(WindowInsets.statusBars),
      ) {
        key(zNewsWebView) {
          AndroidView(
            factory = { zNewsWebView },
            update = { view ->
              val isVisible = currentTab == AppTab.ZNEWS
              val targetVisibility = if (isVisible) View.VISIBLE else View.INVISIBLE
              if (view.visibility != targetVisibility) {
                view.visibility = targetVisibility
              }
              val targetFocusability = if (isVisible) {
                ViewGroup.FOCUS_AFTER_DESCENDANTS
              } else {
                ViewGroup.FOCUS_BLOCK_DESCENDANTS
              }
              if (view.descendantFocusability != targetFocusability) {
                view.descendantFocusability = targetFocusability
              }
              if (!isVisible && view.hasFocus()) {
                view.clearFocus()
              }
            },
            modifier = Modifier.fillMaxSize(),
          )
        }

        if (currentTab == AppTab.ZNEWS && zNewsState.isLoading && zNewsState.progress in 1..99) {
          LinearProgressIndicator(
            progress = { zNewsState.progress / 100f },
            modifier = Modifier
              .fillMaxWidth()
              .height(2.dp)
              .align(Alignment.TopCenter),
          )
        }

        if (currentTab == AppTab.ZNEWS && zNewsState.errorMessage != null) {
          ErrorOverlay(
            title = "zNews에 연결할 수 없습니다",
            message = zNewsState.errorMessage,
            onRetry = onRetryZNews,
          )
        }
      }

      // Persistent WebView 2: External news article reader with its own top bar so
      // toggling ArticleTopBar/immersive/offline banner never resizes zNewsWebView.
      Column(
        modifier = Modifier
          .fillMaxSize()
          .zIndex(if (currentTab == AppTab.ARTICLE_VIEWER) 1f else 0f),
      ) {
        if (currentTab == AppTab.ARTICLE_VIEWER) {
          ArticleTopBar(
            state = articleState,
            textZoom = articleTextZoom,
            isImmersive = isImmersiveArticle,
            adBlockEnabled = adBlockEnabled,
            actions = articleBarActions,
          )
          if (!isOnline) {
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.secondaryContainer)
                .padding(horizontal = 12.dp, vertical = 5.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Icon(
                imageVector = Icons.Rounded.WifiOff,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSecondaryContainer,
                modifier = Modifier.size(14.dp),
              )
              Text(
                text = "오프라인 모드 · 캐시된 페이지나 zNews 오프라인 저장함을 이용할 수 있습니다",
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSecondaryContainer,
              )
            }
          }
        }

        Box(
          modifier = Modifier
            .weight(1f)
            .fillMaxWidth(),
        ) {
          key(articleWebView) {
            AndroidView(
              factory = { articleWebView },
              update = { view ->
                val isVisible = currentTab == AppTab.ARTICLE_VIEWER && hasOpenedArticle
                val targetVisibility = when {
                  isVisible -> View.VISIBLE
                  hasOpenedArticle -> View.INVISIBLE
                  else -> View.GONE
                }
                if (view.visibility != targetVisibility) {
                  view.visibility = targetVisibility
                }
                val targetFocusability = if (isVisible) {
                  ViewGroup.FOCUS_AFTER_DESCENDANTS
                } else {
                  ViewGroup.FOCUS_BLOCK_DESCENDANTS
                }
                if (view.descendantFocusability != targetFocusability) {
                  view.descendantFocusability = targetFocusability
                }
                if (!isVisible && view.hasFocus()) {
                  view.clearFocus()
                }
              },
              modifier = Modifier.fillMaxSize(),
            )
          }

          if (currentTab == AppTab.ARTICLE_VIEWER && !hasOpenedArticle) {
            EmptyArticleState(onGoToZNews = { onSelectTab(AppTab.ZNEWS) })
          } else if (currentTab == AppTab.ARTICLE_VIEWER && articleState.errorMessage != null) {
            ErrorOverlay(
              title = "기사를 불러올 수 없습니다",
              message = articleState.errorMessage,
              onRetry = onRetryArticle,
            )
          }
        }
      }

      // Overlay the bottom dock so hiding/showing on scroll never resizes either WebView.
      AnimatedVisibility(
        visible = showBottomDock,
        enter = slideInVertically(initialOffsetY = { it }),
        exit = slideOutVertically(targetOffsetY = { it }),
        modifier = Modifier
          .align(Alignment.BottomCenter)
          .zIndex(2f),
      ) {
        CompactBottomDock(
          currentTab = currentTab,
          hasOpenedArticle = hasOpenedArticle,
          onSelectZNews = {
            if (currentTab == AppTab.ZNEWS) {
              val now = SystemClock.elapsedRealtime()
              if (now - lastSwitchedToZNewsAt >= ZNEWS_RETURN_SCROLL_TOP_GUARD_MS) {
                zNewsWebView.evaluateJavascript(
                  "window.scrollTo({ top: 0, behavior: 'smooth' });",
                  null,
                )
              }
            } else {
              lastSwitchedToZNewsAt = SystemClock.elapsedRealtime()
              isImmersiveArticle = false
              onSelectTab(AppTab.ZNEWS)
            }
          },
          onSelectArticle = {
            if (currentTab == AppTab.ARTICLE_VIEWER) {
              articleWebView.evaluateJavascript(
                "window.scrollTo({ top: 0, behavior: 'smooth' });",
                null,
              )
            } else {
              onSelectTab(AppTab.ARTICLE_VIEWER)
            }
          },
        )
      }
    }
  }
}
