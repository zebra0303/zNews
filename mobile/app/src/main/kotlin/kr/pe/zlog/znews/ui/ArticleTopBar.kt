package kr.pe.zlog.znews.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.webview.WebViewPageState

@Composable
fun ArticleTopBar(
  state: WebViewPageState,
  onBack: () -> Unit,
  onForward: () -> Unit,
  onReload: () -> Unit,
  onOpenExternal: () -> Unit,
  onShare: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val host = UrlRouter.extractDisplayHost(state.url)
  val hasUrl = state.url.isNotBlank()
  val displayTitle = state.title.ifBlank { host.ifBlank { "뉴스 조회" } }

  Surface(
    modifier = modifier.fillMaxWidth(),
    color = MaterialTheme.colorScheme.surface,
    tonalElevation = 1.dp,
  ) {
    Column(modifier = Modifier.windowInsetsPadding(WindowInsets.statusBars)) {
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .height(52.dp)
          .padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        IconButton(
          onClick = onBack,
          enabled = state.canGoBack,
          modifier = Modifier.size(38.dp),
        ) {
          Icon(
            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
            contentDescription = "뒤로",
            modifier = Modifier.size(20.dp),
          )
        }

        IconButton(
          onClick = onForward,
          enabled = state.canGoForward,
          modifier = Modifier.size(38.dp),
        ) {
          Icon(
            imageVector = Icons.AutoMirrored.Rounded.ArrowForward,
            contentDescription = "앞으로",
            modifier = Modifier.size(20.dp),
          )
        }

        Column(
          modifier = Modifier
            .weight(1f)
            .padding(horizontal = 6.dp),
        ) {
          Text(
            text = displayTitle,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
          if (host.isNotBlank()) {
            Text(
              text = host,
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
        }

        IconButton(
          onClick = onReload,
          enabled = hasUrl,
          modifier = Modifier.size(38.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.Refresh,
            contentDescription = "새로고침",
            modifier = Modifier.size(20.dp),
          )
        }

        IconButton(
          onClick = onShare,
          enabled = hasUrl,
          modifier = Modifier.size(38.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.Share,
            contentDescription = "공유",
            modifier = Modifier.size(19.dp),
          )
        }

        IconButton(
          onClick = onOpenExternal,
          enabled = hasUrl,
          modifier = Modifier.size(38.dp),
        ) {
          Icon(
            imageVector = Icons.AutoMirrored.Rounded.OpenInNew,
            contentDescription = "외부 브라우저로 열기",
            modifier = Modifier.size(19.dp),
          )
        }
      }

      if (state.isLoading && state.progress in 1..99) {
        LinearProgressIndicator(
          progress = { state.progress / 100f },
          modifier = Modifier
            .fillMaxWidth()
            .height(2.dp),
        )
      } else {
        HorizontalDivider(
          thickness = 0.5.dp,
          color = MaterialTheme.colorScheme.outlineVariant,
        )
      }
    }
  }
}
