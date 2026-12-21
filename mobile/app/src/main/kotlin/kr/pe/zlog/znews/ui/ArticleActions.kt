package kr.pe.zlog.znews.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import kr.pe.zlog.znews.webview.WebViewFactory

object ArticleActions {

  fun copyUrl(context: Context, url: String) {
    if (url.isBlank()) return
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    if (clipboard == null) {
      Toast.makeText(context, "클립보드에 접근할 수 없습니다", Toast.LENGTH_SHORT).show()
      return
    }
    clipboard.setPrimaryClip(ClipData.newPlainText("article_url", url))
    Toast.makeText(context, "링크가 복사되었습니다", Toast.LENGTH_SHORT).show()
  }

  fun shareArticle(context: Context, title: String, url: String) {
    if (url.isBlank()) return
    val shareText = if (title.isNotBlank()) "$title\n$url" else url
    val sendIntent = Intent(Intent.ACTION_SEND).apply {
      type = "text/plain"
      putExtra(Intent.EXTRA_SUBJECT, title)
      putExtra(Intent.EXTRA_TEXT, shareText)
    }
    try {
      context.startActivity(Intent.createChooser(sendIntent, "기사 공유"))
    } catch (_: ActivityNotFoundException) {
      Toast.makeText(context, "공유할 수 있는 앱이 없습니다", Toast.LENGTH_SHORT).show()
    } catch (_: Exception) {
      Toast.makeText(context, "기사를 공유하지 못했습니다", Toast.LENGTH_SHORT).show()
    }
  }

  fun openExternal(context: Context, url: String) {
    if (url.isBlank()) return
    if (!WebViewFactory.launchExternalIntent(context, url)) {
      Toast.makeText(context, "외부 브라우저를 열 수 없습니다", Toast.LENGTH_SHORT).show()
    }
  }
}
