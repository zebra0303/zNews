package kr.pe.zlog.znews.webview

/**
 * Pure Kotlin helper that filters transient WebView aborts and translates low-level
 * Chromium/Android error codes into concise Korean messages for the user.
 */
object WebViewErrorMapper {
  // Mirrors android.webkit.WebViewClient.ERROR_* constants for JVM unit testability
  const val ERROR_HOST_LOOKUP = -2
  const val ERROR_CONNECT = -6
  const val ERROR_TIMEOUT = -8
  const val ERROR_REDIRECT_LOOP = -9
  const val ERROR_FAILED_SSL_HANDSHAKE = -11

  /**
   * Returns true when the error represents an intentional navigation cancellation
   * (e.g., user tapped a new article before the previous load finished).
   */
  fun shouldIgnoreError(errorCode: Int, description: String?): Boolean {
    val desc = description?.trim().orEmpty()
    if (desc.equals("net::ERR_ABORTED", ignoreCase = true)) {
      return true
    }
    if (desc.equals("net::ERR_BLOCKED_BY_RESPONSE", ignoreCase = true) && errorCode == -1) {
      return false
    }
    return false
  }

  fun mapErrorMessage(
    errorCode: Int,
    description: String?,
    fallbackMessage: String,
  ): String {
    val normalized = description?.trim()?.uppercase().orEmpty()

    return when {
      errorCode == ERROR_HOST_LOOKUP ||
        normalized.contains("ERR_INTERNET_DISCONNECTED") ||
        normalized.contains("ERR_NAME_NOT_RESOLVED") ||
        normalized.contains("ERR_ADDRESS_UNREACHABLE") ||
        normalized.contains("ERR_NETWORK_CHANGED") ->
        "인터넷 연결 또는 사이트 주소를 확인할 수 없습니다."

      errorCode == ERROR_CONNECT ||
        normalized.contains("ERR_CONNECTION_REFUSED") ||
        normalized.contains("ERR_CONNECTION_RESET") ||
        normalized.contains("ERR_CONNECTION_CLOSED") ->
        "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요."

      errorCode == ERROR_TIMEOUT ||
        normalized.contains("ERR_TIMED_OUT") ||
        normalized.contains("ERR_CONNECTION_TIMED_OUT") ->
        "응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요."

      errorCode == ERROR_FAILED_SSL_HANDSHAKE ||
        normalized.contains("ERR_CERT_") ||
        normalized.contains("ERR_SSL_") ->
        "보안 연결(HTTPS)을 설정할 수 없습니다."

      errorCode == ERROR_REDIRECT_LOOP ||
        normalized.contains("ERR_TOO_MANY_REDIRECTS") ->
        "페이지 리디렉션이 너무 많아 열 수 없습니다."

      else -> fallbackMessage
    }
  }
}
