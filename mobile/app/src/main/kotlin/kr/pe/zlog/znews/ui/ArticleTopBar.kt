package kr.pe.zlog.znews.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.FullscreenExit
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.TextDecrease
import androidx.compose.material.icons.rounded.TextIncrease
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kr.pe.zlog.znews.routing.UrlRouter
import kr.pe.zlog.znews.webview.WebViewPageState

@Composable
fun ArticleTopBar(
  state: WebViewPageState,
  textZoom: Int,
  isImmersive: Boolean,
  adBlockEnabled: Boolean,
  onNavigateBackOrFeed: () -> Unit,
  onForward: () -> Unit,
  onReload: () -> Unit,
  onZoomIn: () -> Unit,
  onZoomOut: () -> Unit,
  onResetZoom: () -> Unit,
  onToggleImmersive: () -> Unit,
  onToggleAdBlock: () -> Unit,
  onCopyUrl: () -> Unit,
  onShare: () -> Unit,
  onOpenExternal: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val host = UrlRouter.extractDisplayHost(state.url)
  val hasUrl = state.url.isNotBlank()
  val displayTitle = state.title.ifBlank { host.ifBlank { "뉴스 조회" } }
  var menuExpanded by remember { mutableStateOf(false) }

  Surface(
    modifier = modifier.fillMaxWidth(),
    color = MaterialTheme.colorScheme.surface,
    tonalElevation = 1.dp,
  ) {
    Column(modifier = Modifier.windowInsetsPadding(WindowInsets.statusBars)) {
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .height(44.dp)
          .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        IconButton(
          onClick = onNavigateBackOrFeed,
          modifier = Modifier.size(36.dp),
        ) {
          Icon(
            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
            contentDescription = if (state.canGoBack) "뒤로" else "피드로 돌아가기",
            modifier = Modifier.size(20.dp),
          )
        }

        Column(
          modifier = Modifier
            .weight(1f)
            .padding(horizontal = 4.dp),
          verticalArrangement = Arrangement.Center,
        ) {
          Text(
            text = displayTitle,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
          if (host.isNotBlank()) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Text(
                text = host,
                fontSize = 11.sp,
                lineHeight = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
              if (adBlockEnabled && state.blockedAdCount > 0) {
                Text(
                  text = "광고 ${state.blockedAdCount} 차단",
                  fontSize = 10.sp,
                  lineHeight = 12.sp,
                  fontWeight = FontWeight.SemiBold,
                  color = MaterialTheme.colorScheme.primary,
                  modifier = Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f))
                    .padding(horizontal = 4.dp, vertical = 1.dp),
                )
              }
              if (textZoom != 100) {
                Text(
                  text = "${textZoom}%",
                  fontSize = 10.sp,
                  lineHeight = 12.sp,
                  fontWeight = FontWeight.Bold,
                  color = MaterialTheme.colorScheme.primary,
                  modifier = Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f))
                    .padding(horizontal = 4.dp, vertical = 1.dp),
                )
              }
            }
          }
        }

        IconButton(
          onClick = onReload,
          enabled = hasUrl,
          modifier = Modifier.size(34.dp),
        ) {
          Icon(
            imageVector = Icons.Rounded.Refresh,
            contentDescription = "새로고침",
            modifier = Modifier.size(18.dp),
          )
        }

        IconButton(
          onClick = onToggleImmersive,
          enabled = hasUrl,
          modifier = Modifier.size(34.dp),
        ) {
          Icon(
            imageVector = if (isImmersive) Icons.Rounded.FullscreenExit else Icons.Rounded.Fullscreen,
            contentDescription = if (isImmersive) "하단 탭 보이기" else "전체 화면 읽기",
            modifier = Modifier.size(19.dp),
          )
        }

        Box {
          IconButton(
            onClick = { menuExpanded = true },
            enabled = hasUrl,
            modifier = Modifier.size(34.dp),
          ) {
            Icon(
              imageVector = Icons.Rounded.MoreVert,
              contentDescription = "더보기",
              modifier = Modifier.size(19.dp),
            )
          }

          DropdownMenu(
            expanded = menuExpanded,
            onDismissRequest = { menuExpanded = false },
          ) {
            if (state.canGoForward) {
              DropdownMenuItem(
                text = { Text("앞으로 이동") },
                leadingIcon = {
                  Icon(
                    imageVector = Icons.AutoMirrored.Rounded.ArrowForward,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                  )
                },
                onClick = {
                  menuExpanded = false
                  onForward()
                },
              )
            }

            DropdownMenuItem(
              text = { Text("글자 크게 (${(textZoom + 10).coerceAtMost(140)}%)") },
              enabled = textZoom < 140,
              leadingIcon = {
                Icon(
                  imageVector = Icons.Rounded.TextIncrease,
                  contentDescription = null,
                  modifier = Modifier.size(18.dp),
                )
              },
              onClick = {
                onZoomIn()
              },
            )

            DropdownMenuItem(
              text = { Text("글자 작게 (${(textZoom - 10).coerceAtLeast(80)}%)") },
              enabled = textZoom > 80,
              leadingIcon = {
                Icon(
                  imageVector = Icons.Rounded.TextDecrease,
                  contentDescription = null,
                  modifier = Modifier.size(18.dp),
                )
              },
              onClick = {
                onZoomOut()
              },
            )

            if (textZoom != 100) {
              DropdownMenuItem(
                text = { Text("글자 크기 기본값 (100%)") },
                onClick = {
                  menuExpanded = false
                  onResetZoom()
                },
              )
            }

            DropdownMenuItem(
              text = {
                val statusLabel = if (adBlockEnabled) "켜짐" else "꺼짐"
                Text("광고 차단 ($statusLabel)")
              },
              leadingIcon = {
                Icon(
                  imageVector = Icons.Rounded.Shield,
                  contentDescription = null,
                  tint = if (adBlockEnabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                  modifier = Modifier.size(18.dp),
                )
              },
              onClick = {
                menuExpanded = false
                onToggleAdBlock()
              },
            )

            HorizontalDivider()

            DropdownMenuItem(
              text = { Text("링크 복사") },
              leadingIcon = {
                Icon(
                  imageVector = Icons.Rounded.ContentCopy,
                  contentDescription = null,
                  modifier = Modifier.size(18.dp),
                )
              },
              onClick = {
                menuExpanded = false
                onCopyUrl()
              },
            )

            DropdownMenuItem(
              text = { Text("기사 공유") },
              leadingIcon = {
                Icon(
                  imageVector = Icons.Rounded.Share,
                  contentDescription = null,
                  modifier = Modifier.size(18.dp),
                )
              },
              onClick = {
                menuExpanded = false
                onShare()
              },
            )

            DropdownMenuItem(
              text = { Text("외부 브라우저로 열기") },
              leadingIcon = {
                Icon(
                  imageVector = Icons.AutoMirrored.Rounded.OpenInNew,
                  contentDescription = null,
                  modifier = Modifier.size(18.dp),
                )
              },
              onClick = {
                menuExpanded = false
                onOpenExternal()
              },
            )
          }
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
