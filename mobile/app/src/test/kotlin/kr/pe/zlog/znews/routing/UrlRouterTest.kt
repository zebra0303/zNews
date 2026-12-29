package kr.pe.zlog.znews.routing

import kr.pe.zlog.znews.auth.MobileAuthHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlRouterTest {

  @Test
  fun `routes zNews origin URLs to stay inside zNews WebView`() {
    assertEquals(
      ZNewsRoute.KEEP_IN_ZNEWS,
      UrlRouter.routeFromZNews("https://znews.zlog.pe.kr/"),
    )
    assertEquals(
      ZNewsRoute.KEEP_IN_ZNEWS,
      UrlRouter.routeFromZNews("https://znews.zlog.pe.kr/admin"),
    )
    assertEquals(
      ZNewsRoute.KEEP_IN_ZNEWS,
      UrlRouter.routeFromZNews("http://ZNEWS.ZLOG.PE.KR/?filter=ko"),
    )
  }

  @Test
  fun `routes external http and https article links to article viewer WebView`() {
    assertEquals(
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromZNews("https://www.quantamagazine.org/prime-proof/"),
    )
    assertEquals(
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromZNews("http://arxiv.org/abs/2612.01234v1"),
    )
    assertEquals(
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromZNews("https://news.google.com/rss/articles/CBMi123"),
    )
    // Subdomain spoofing or suffix match must NOT be treated as zNews origin
    assertEquals(
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromZNews("https://evil-znews.zlog.pe.kr/article"),
    )
  }

  @Test
  fun `routes Korean press URLs containing unencoded special characters`() {
    val bracketPipeUrl = "https://www.mk.co.kr/news/it/11223344?title=[속보] AI|반도체&rate=100%"
    assertEquals(
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromZNews(bracketPipeUrl),
    )
    assertEquals(
      ArticleRoute.KEEP_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromArticleViewer(bracketPipeUrl),
    )
    assertEquals("mk.co.kr", UrlRouter.extractDisplayHost(bracketPipeUrl))
  }

  @Test
  fun `rejects malformed authorities while allowing valid schemes`() {
    assertNull(UrlRouter.parseSafeUri("https://evil.com:notaport/article")?.host)
    assertNull(UrlRouter.parseSafeUri("https://[invalid-ipv6/article"))
    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("https://evil.com:notaport/article"))
    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("https://[invalid-ipv6/article"))
    assertEquals("", UrlRouter.extractDisplayHost("https://evil.com:notaport/article"))
  }

  @Test
  fun `routes external action schemes to system intent and blocks unsafe schemes`() {
    assertEquals(ZNewsRoute.OPEN_EXTERNAL_INTENT, UrlRouter.routeFromZNews("mailto:hi@example.com"))
    assertEquals(ZNewsRoute.OPEN_EXTERNAL_INTENT, UrlRouter.routeFromZNews("tel:+821012345678"))
    assertEquals(
      ArticleRoute.OPEN_EXTERNAL_INTENT,
      UrlRouter.routeFromArticleViewer("intent://open#Intent;scheme=https;end"),
    )

    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("javascript:alert(1)"))
    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("file:///etc/passwd"))
    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("content://media/external/file/1"))
    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("data:text/html,<h1>hi</h1>"))
    assertEquals(ZNewsRoute.BLOCK, UrlRouter.routeFromZNews("   "))

    assertEquals(ArticleRoute.BLOCK, UrlRouter.routeFromArticleViewer("javascript:void(0)"))
    assertEquals(ArticleRoute.BLOCK, UrlRouter.routeFromArticleViewer("file:///sdcard/a.html"))
  }

  @Test
  fun `keeps external http and https links inside article viewer WebView`() {
    assertEquals(
      ArticleRoute.KEEP_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromArticleViewer("https://www.theverge.com/story"),
    )
    assertEquals(
      ArticleRoute.KEEP_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromArticleViewer("http://example.org/news"),
    )
  }

  @Test
  fun `extracts clean display host stripping www prefix`() {
    assertEquals("quantamagazine.org", UrlRouter.extractDisplayHost("https://www.quantamagazine.org/a"))
    assertEquals("arxiv.org", UrlRouter.extractDisplayHost("http://arxiv.org/abs/2612.01234"))
    assertEquals("znews.zlog.pe.kr", UrlRouter.extractDisplayHost("https://znews.zlog.pe.kr/admin"))
    assertEquals("", UrlRouter.extractDisplayHost(null))
    assertEquals("", UrlRouter.extractDisplayHost("not a url"))
  }

  @Test
  fun `resolves system back navigation across dual tabs`() {
    assertEquals(
      BackAction.GO_BACK_ARTICLE,
      UrlRouter.resolveBackAction(
        currentTab = AppTab.ARTICLE_VIEWER,
        zNewsCanGoBack = true,
        articleCanGoBack = true,
      ),
    )
    assertEquals(
      BackAction.SWITCH_TO_ZNEWS,
      UrlRouter.resolveBackAction(
        currentTab = AppTab.ARTICLE_VIEWER,
        zNewsCanGoBack = false,
        articleCanGoBack = false,
      ),
    )
    assertEquals(
      BackAction.GO_BACK_ZNEWS,
      UrlRouter.resolveBackAction(
        currentTab = AppTab.ZNEWS,
        zNewsCanGoBack = true,
        articleCanGoBack = true,
      ),
    )
    assertEquals(
      BackAction.EXIT_APP,
      UrlRouter.resolveBackAction(
        currentTab = AppTab.ZNEWS,
        zNewsCanGoBack = false,
        articleCanGoBack = true,
      ),
    )
  }

  @Test
  fun `routes Google OAuth start URL to Chrome Custom Tabs`() {
    assertEquals(
      ZNewsRoute.OPEN_GOOGLE_AUTH,
      UrlRouter.routeFromZNews("https://znews.zlog.pe.kr/api/auth/google/start"),
    )
    assertEquals(
      ZNewsRoute.OPEN_GOOGLE_AUTH,
      UrlRouter.routeFromZNews("https://znews.zlog.pe.kr/api/auth/google/start?next=%2Fadmin"),
    )
    assertEquals(
      ZNewsRoute.OPEN_GOOGLE_AUTH,
      UrlRouter.routeFromZNews("https://znews.zlog.pe.kr/api/auth/google/start/"),
    )
    // Evil subdomain must NOT trigger Google auth route
    assertEquals(
      ZNewsRoute.OPEN_IN_ARTICLE_VIEWER,
      UrlRouter.routeFromZNews("https://evil-znews.zlog.pe.kr/api/auth/google/start"),
    )
  }

  @Test
  fun `builds Android Google auth URL preserving safe relative next target`() {
    val withSafeNext = UrlRouter.buildAndroidGoogleAuthUrl(
      rawStartUrl = "https://znews.zlog.pe.kr/api/auth/google/start?next=%2Fadmin",
      nonceChallenge = "abc_123",
    )
    assertEquals(
      "https://znews.zlog.pe.kr/api/auth/google/start?client=android&nonce_challenge=abc_123&next=%2Fadmin",
      withSafeNext,
    )

    val withUnsafeNext = UrlRouter.buildAndroidGoogleAuthUrl(
      rawStartUrl = "https://znews.zlog.pe.kr/api/auth/google/start?next=https%3A%2F%2Fevil.com",
      nonceChallenge = "abc_123",
    )
    assertEquals(
      "https://znews.zlog.pe.kr/api/auth/google/start?client=android&nonce_challenge=abc_123",
      withUnsafeNext,
    )
  }

  @Test
  fun `parses deep link auth callback URIs and builds exchange or error URLs`() {
    val validCode = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"
    assertEquals(
      MobileAuthCallbackResult.Success(validCode),
      UrlRouter.parseAuthCallbackUri("znews://auth/callback?code=$validCode"),
    )
    assertEquals(
      MobileAuthCallbackResult.Failure("google_cancelled"),
      UrlRouter.parseAuthCallbackUri("znews://auth/callback?error=google_cancelled"),
    )
    assertEquals(
      MobileAuthCallbackResult.Failure("google_state_invalid"),
      UrlRouter.parseAuthCallbackUri("znews://auth/callback?code=too_short"),
    )
    assertNull(UrlRouter.parseAuthCallbackUri("https://znews.zlog.pe.kr/callback?code=$validCode"))
    assertNull(UrlRouter.parseAuthCallbackUri("znews://other/callback?code=$validCode"))

    assertEquals(
      "https://znews.zlog.pe.kr/api/auth/mobile/exchange?code=$validCode&nonce=verifier_123",
      UrlRouter.buildMobileExchangeUrl(validCode, "verifier_123"),
    )
    assertEquals(
      "code=$validCode&nonce=verifier%2B123",
      String(UrlRouter.buildMobileExchangePostBody(validCode, "verifier+123"), Charsets.UTF_8),
    )
    assertEquals(
      "nonce=verifier%2B123&mode=resume",
      String(UrlRouter.buildMobileResumePostBody("verifier+123"), Charsets.UTF_8),
    )
    assertEquals(
      "https://znews.zlog.pe.kr/login?error=google_cancelled",
      UrlRouter.buildLoginErrorUrl("google_cancelled"),
    )
    assertEquals(
      "https://znews.zlog.pe.kr/login?error=google_failed",
      UrlRouter.buildLoginErrorUrl("bad!error"),
    )
  }

  @Test
  fun `generates unique URL-safe nonce verifier and SHA-256 challenge pairs`() {
    val first = MobileAuthHelper.generateNoncePair()
    val second = MobileAuthHelper.generateNoncePair()
    assertTrue(first.verifier.length >= 43)
    assertTrue(first.challenge.length >= 43)
    assertNotEquals(first.verifier, second.verifier)
    assertNotEquals(first.challenge, second.challenge)
  }
}
