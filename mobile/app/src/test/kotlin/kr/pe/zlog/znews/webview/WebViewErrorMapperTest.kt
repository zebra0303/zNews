package kr.pe.zlog.znews.webview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewErrorMapperTest {

  @Test
  fun ignoresAbortedNavigationErrors() {
    assertTrue(WebViewErrorMapper.shouldIgnoreError(-1, "net::ERR_ABORTED"))
    assertTrue(WebViewErrorMapper.shouldIgnoreError(-1, "  NET::ERR_ABORTED "))
    assertFalse(WebViewErrorMapper.shouldIgnoreError(-2, "net::ERR_INTERNET_DISCONNECTED"))
    assertFalse(WebViewErrorMapper.shouldIgnoreError(-8, null))
  }

  @Test
  fun mapsNetworkAndSslErrorsToFriendlyKoreanMessages() {
    val fallback = "기본 오류 메시지"

    assertEquals(
      "인터넷 연결 또는 사이트 주소를 확인할 수 없습니다.",
      WebViewErrorMapper.mapErrorMessage(
        WebViewErrorMapper.ERROR_HOST_LOOKUP,
        "net::ERR_NAME_NOT_RESOLVED",
        fallback,
      ),
    )
    assertEquals(
      "인터넷 연결 또는 사이트 주소를 확인할 수 없습니다.",
      WebViewErrorMapper.mapErrorMessage(-1, "net::ERR_INTERNET_DISCONNECTED", fallback),
    )
    assertEquals(
      "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.",
      WebViewErrorMapper.mapErrorMessage(WebViewErrorMapper.ERROR_CONNECT, null, fallback),
    )
    assertEquals(
      "응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.",
      WebViewErrorMapper.mapErrorMessage(WebViewErrorMapper.ERROR_TIMEOUT, "net::ERR_TIMED_OUT", fallback),
    )
    assertEquals(
      "보안 연결(HTTPS)을 설정할 수 없습니다.",
      WebViewErrorMapper.mapErrorMessage(WebViewErrorMapper.ERROR_FAILED_SSL_HANDSHAKE, null, fallback),
    )
    assertEquals(
      "페이지 리디렉션이 너무 많아 열 수 없습니다.",
      WebViewErrorMapper.mapErrorMessage(WebViewErrorMapper.ERROR_REDIRECT_LOOP, null, fallback),
    )
    assertEquals(
      fallback,
      WebViewErrorMapper.mapErrorMessage(-1, "net::ERR_FAILED", fallback),
    )
  }
}
