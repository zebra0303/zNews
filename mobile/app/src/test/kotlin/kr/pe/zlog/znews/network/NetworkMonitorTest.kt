package kr.pe.zlog.znews.network

import android.webkit.WebSettings
import org.junit.Assert.assertEquals
import org.junit.Test

class NetworkMonitorTest {

  @Test
  fun resolvesDefaultCacheModeWhenOnlineAndCacheFallbackWhenOffline() {
    assertEquals(WebSettings.LOAD_DEFAULT, NetworkMonitor.resolveWebViewCacheMode(true))
    assertEquals(
      WebSettings.LOAD_CACHE_ELSE_NETWORK,
      NetworkMonitor.resolveWebViewCacheMode(false),
    )
  }
}
