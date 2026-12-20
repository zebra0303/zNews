package kr.pe.zlog.znews.ui

import android.content.Intent
import android.view.View
import android.webkit.WebView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Article
import androidx.compose.material.icons.rounded.DynamicFeed
import androidx.compose.material.icons.rounded.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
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
  onSelectTab: (AppTab) -> Unit,
  onRetryZNews: () -> Unit,
  onRetryArticle: () -> Unit,
  onExitApp: () -> Unit,
) {
  val context = LocalContext.current

  BackHandler(enabled = true) {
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
          onBack = { if (articleWebView.canGoBack()) articleWebView.goBack() },
          onForward = { if (articleWebView.canGoForward()) articleWebView.goForward() },
          onReload = { articleWebView.reload() },
          onOpenExternal = {
            if (articleState.url.isNotBlank()) {
              WebViewFactory.launchExternalIntent(context, articleState.url)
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
        )
      }
    },
    bottomBar = {
      NavigationBar(
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 2.dp,
      ) {
        NavigationBarItem(
          selected = currentTab == AppTab.ZNEWS,
          onClick = {
            if (currentTab == AppTab.ZNEWS) {
              zNewsWebView.scrollTo(0, 0)
            } else {
              onSelectTab(AppTab.ZNEWS)
            }
          },
          icon = {
            Icon(
              imageVector = Icons.Rounded.DynamicFeed,
              contentDescription = "zNews",
            )
          },
          label = { Text("zNews") },
        )

        NavigationBarItem(
          selected = currentTab == AppTab.ARTICLE_VIEWER,
          onClick = { onSelectTab(AppTab.ARTICLE_VIEWER) },
          icon = {
            Icon(
              imageVector = Icons.AutoMirrored.Rounded.Article,
              contentDescription = "뉴스 조회",
            )
          },
          label = { Text("뉴스 조회") },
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
      Icon(
        imageVector = Icons.AutoMirrored.Rounded.Article,
        contentDescription = null,
        tint = MaterialTheme.colorScheme.primary,
        modifier = Modifier.size(48.dp),
      )
      Spacer(modifier = Modifier.height(16.dp))
      Text(
        text = "열람 중인 기사가 없습니다",
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.SemiBold,
      )
      Spacer(modifier = Modifier.height(8.dp))
      Text(
        text = "zNews 탭에서 기사를 누르면 외부 브라우저로 이동하지 않고 이곳에서 바로 읽을 수 있습니다.",
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
      )
      Spacer(modifier = Modifier.height(20.dp))
      Button(onClick = onGoToZNews) {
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
      Icon(
        imageVector = Icons.Rounded.WifiOff,
        contentDescription = null,
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(44.dp),
      )
      Spacer(modifier = Modifier.height(16.dp))
      Text(
        text = title,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.SemiBold,
      )
      Spacer(modifier = Modifier.height(8.dp))
      Text(
        text = message,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
      )
      Spacer(modifier = Modifier.height(20.dp))
      Button(onClick = onRetry) {
        Text("다시 시도")
      }
    }
  }
}
