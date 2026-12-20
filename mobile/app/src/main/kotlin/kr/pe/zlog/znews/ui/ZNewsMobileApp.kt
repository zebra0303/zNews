package kr.pe.zlog.znews.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.view.View
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Article
import androidx.compose.material.icons.rounded.DynamicFeed
import androidx.compose.material.icons.rounded.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kr.pe.zlog.znews.routing.AppTab
import kr.pe.zlog.znews.routing.BackAction
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.webview.WebViewFactory
import kr.pe.zlog.znews.webview.WebViewPageState

@Composable
fun ZNewsMobileApp(
  currentTab: AppTab,
  zNewsWebView: WebView,
  articleWebView: WebView,
  zNewsState: WebViewPageState,
  articleState: WebViewPageState,
  hasOpenedArticle: Boolean,
  adBlockEnabled: Boolean,
  onSelectTab: (AppTab) -> Unit,
  onToggleAdBlock: () -> Unit,
  onRetryZNews: () -> Unit,
  onRetryArticle: () -> Unit,
  onExitApp: () -> Unit,
) {
  val context = LocalContext.current
  var articleTextZoom by remember { mutableIntStateOf(100) }
  var isImmersiveArticle by remember { mutableStateOf(false) }

  val applyArticleZoom: (Int) -> Unit = { nextZoom ->
    val clamped = nextZoom.coerceIn(80, 140)
    articleTextZoom = clamped
    articleWebView.settings.textZoom = clamped
  }

  val showBottomDock = !(currentTab == AppTab.ARTICLE_VIEWER && isImmersiveArticle && hasOpenedArticle)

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
      BackAction.EXIT_APP -> onExitApp()
    }
  }

  Scaffold(
    modifier = Modifier.fillMaxSize(),
    containerColor = MaterialTheme.colorScheme.background,
    contentWindowInsets = WindowInsets(0, 0, 0, 0),
    topBar = {
      if (currentTab == AppTab.ARTICLE_VIEWER) {
        ArticleTopBar(
          state = articleState,
          textZoom = articleTextZoom,
          isImmersive = isImmersiveArticle,
          adBlockEnabled = adBlockEnabled,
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
          onZoomIn = { applyArticleZoom(articleTextZoom + 10) },
          onZoomOut = { applyArticleZoom(articleTextZoom - 10) },
          onResetZoom = { applyArticleZoom(100) },
          onToggleImmersive = { isImmersiveArticle = !isImmersiveArticle },
          onToggleAdBlock = onToggleAdBlock,
          onCopyUrl = {
            if (articleState.url.isNotBlank()) {
              val clipboard =
                context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
              clipboard?.setPrimaryClip(ClipData.newPlainText("article_url", articleState.url))
              Toast.makeText(context, "링크가 복사되었습니다", Toast.LENGTH_SHORT).show()
            }
          },
          onShare = {
            if (articleState.url.isNotBlank()) {
              val shareText = if (articleState.title.isNotBlank()) {
                "${articleState.title}\n${articleState.url}"
              } else {
                articleState.url
              }
              val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, articleState.title)
                putExtra(Intent.EXTRA_TEXT, shareText)
              }
              context.startActivity(Intent.createChooser(sendIntent, "기사 공유"))
            }
          },
          onOpenExternal = {
            if (articleState.url.isNotBlank()) {
              WebViewFactory.launchExternalIntent(context, articleState.url)
            }
          },
        )
      }
    },
    bottomBar = {
      AnimatedVisibility(
        visible = showBottomDock,
        enter = slideInVertically(initialOffsetY = { it }),
        exit = slideOutVertically(targetOffsetY = { it }),
      ) {
        CompactBottomDock(
          currentTab = currentTab,
          hasOpenedArticle = hasOpenedArticle,
          onSelectZNews = {
            if (currentTab == AppTab.ZNEWS) {
              zNewsWebView.evaluateJavascript(
                "window.scrollTo({ top: 0, behavior: 'smooth' });",
                null,
              )
            } else {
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
    },
  ) { innerPadding ->
    Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(innerPadding),
    ) {
      // Persistent WebView 1: zNews feed & /admin
      Box(
        modifier = Modifier
          .fillMaxSize()
          .windowInsetsPadding(WindowInsets.statusBars),
      ) {
        AndroidView(
          factory = { zNewsWebView },
          update = { view ->
            view.visibility = if (currentTab == AppTab.ZNEWS) View.VISIBLE else View.GONE
          },
          modifier = Modifier.fillMaxSize(),
        )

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

      // Persistent WebView 2: External news article reader
      Box(modifier = Modifier.fillMaxSize()) {
        AndroidView(
          factory = { articleWebView },
          update = { view ->
            view.visibility =
              if (currentTab == AppTab.ARTICLE_VIEWER && hasOpenedArticle) {
                View.VISIBLE
              } else {
                View.GONE
              }
          },
          modifier = Modifier.fillMaxSize(),
        )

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
  }
}

@Composable
private fun CompactBottomDock(
  currentTab: AppTab,
  hasOpenedArticle: Boolean,
  onSelectZNews: () -> Unit,
  onSelectArticle: () -> Unit,
) {
  Surface(
    modifier = Modifier.fillMaxWidth(),
    color = MaterialTheme.colorScheme.surface,
    tonalElevation = 2.dp,
  ) {
    Column(modifier = Modifier.windowInsetsPadding(WindowInsets.navigationBars)) {
      HorizontalDivider(
        thickness = 0.5.dp,
        color = MaterialTheme.colorScheme.outlineVariant,
      )
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .height(48.dp)
          .padding(horizontal = 10.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        CompactDockTab(
          selected = currentTab == AppTab.ZNEWS,
          label = "zNews",
          icon = Icons.Rounded.DynamicFeed,
          showActiveDot = false,
          onClick = onSelectZNews,
          modifier = Modifier.weight(1f),
        )
        CompactDockTab(
          selected = currentTab == AppTab.ARTICLE_VIEWER,
          label = "뉴스 조회",
          icon = Icons.AutoMirrored.Rounded.Article,
          showActiveDot = hasOpenedArticle && currentTab != AppTab.ARTICLE_VIEWER,
          onClick = onSelectArticle,
          modifier = Modifier.weight(1f),
        )
      }
    }
  }
}

@Composable
private fun CompactDockTab(
  selected: Boolean,
  label: String,
  icon: ImageVector,
  showActiveDot: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val bgColor = if (selected) {
    MaterialTheme.colorScheme.primaryContainer
  } else {
    Color.Transparent
  }
  val contentColor = if (selected) {
    MaterialTheme.colorScheme.onPrimaryContainer
  } else {
    MaterialTheme.colorScheme.onSurfaceVariant
  }

  Row(
    modifier = modifier
      .height(38.dp)
      .clip(RoundedCornerShape(12.dp))
      .background(bgColor)
      .clickable(onClick = onClick)
      .padding(horizontal = 12.dp),
    horizontalArrangement = Arrangement.Center,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Icon(
      imageVector = icon,
      contentDescription = label,
      tint = contentColor,
      modifier = Modifier.size(18.dp),
    )
    Spacer(modifier = Modifier.width(6.dp))
    Text(
      text = label,
      fontSize = 13.sp,
      fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
      color = contentColor,
      maxLines = 1,
    )
    if (showActiveDot) {
      Spacer(modifier = Modifier.width(5.dp))
      Box(
        modifier = Modifier
          .size(6.dp)
          .clip(CircleShape)
          .background(MaterialTheme.colorScheme.primary),
      )
    }
  }
}

@Composable
private fun EmptyArticleState(onGoToZNews: () -> Unit) {
  Surface(
    modifier = Modifier.fillMaxSize(),
    color = MaterialTheme.colorScheme.background,
  ) {
    Column(
      modifier = Modifier
        .fillMaxSize()
        .padding(32.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      Box(
        modifier = Modifier
          .size(64.dp)
          .clip(RoundedCornerShape(18.dp))
          .background(MaterialTheme.colorScheme.primaryContainer),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          imageVector = Icons.AutoMirrored.Rounded.Article,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.onPrimaryContainer,
          modifier = Modifier.size(32.dp),
        )
      }
      Spacer(modifier = Modifier.height(16.dp))
      Text(
        text = "열람 중인 기사가 없습니다",
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
      )
      Spacer(modifier = Modifier.height(6.dp))
      Text(
        text = "zNews 탭에서 기사를 누르면 외부 브라우저로 이동하지 않고\n이곳에서 바로 읽을 수 있습니다.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
      )
      Spacer(modifier = Modifier.height(20.dp))
      Button(
        onClick = onGoToZNews,
        shape = RoundedCornerShape(12.dp),
      ) {
        Text("zNews 피드로 이동")
      }
    }
  }
}

@Composable
private fun ErrorOverlay(
  title: String,
  message: String,
  onRetry: () -> Unit,
) {
  Surface(
    modifier = Modifier.fillMaxSize(),
    color = MaterialTheme.colorScheme.background,
  ) {
    Column(
      modifier = Modifier
        .fillMaxSize()
        .padding(32.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      Box(
        modifier = Modifier
          .size(60.dp)
          .clip(RoundedCornerShape(16.dp))
          .background(MaterialTheme.colorScheme.surfaceVariant),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          imageVector = Icons.Rounded.WifiOff,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.size(30.dp),
        )
      }
      Spacer(modifier = Modifier.height(16.dp))
      Text(
        text = title,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
      )
      Spacer(modifier = Modifier.height(6.dp))
      Text(
        text = message,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
      )
      Spacer(modifier = Modifier.height(20.dp))
      Button(
        onClick = onRetry,
        shape = RoundedCornerShape(12.dp),
      ) {
        Text("다시 시도")
      }
    }
  }
}
