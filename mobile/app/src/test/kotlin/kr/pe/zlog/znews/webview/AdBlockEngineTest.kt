package kr.pe.zlog.znews.webview

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdBlockEngineTest {

  @Test
  fun blocksGlobalAdAndTrackerDomainsAndSubdomains() {
    assertTrue(AdBlockEngine.shouldBlockUrl("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://securepubads.g.doubleclick.net/tag/js/gpt.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://cdn.taboola.com/libtrc/impl.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://widgets.outbrain.com/outbrain.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://static.criteo.net/js/ld/publishertag.js"))
  }

  @Test
  fun blocksKoreanNewsAdNetworksAndAdPaths() {
    assertTrue(AdBlockEngine.shouldBlockUrl("https://static.dable.io/dist/plugin.min.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://t1.daumcdn.net/kas/static/ba.min.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://img.mobon.net/ad/banner.jpg"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://compass.adop.cc/assets/js/adop/adopJ.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://ad.khan.co.kr/banner/123"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://ad.mk.co.kr/script.js"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://ssl.pstatic.net/adimg3/main/banner.png"))
    assertTrue(AdBlockEngine.shouldBlockUrl("https://ad.mk.co.kr/banner?slot=[top]|1"))
  }

  @Test
  fun allowsLegitimateNewsContentAndAssets() {
    assertFalse(AdBlockEngine.shouldBlockUrl("https://www.khan.co.kr/article/202612200800001"))
    assertFalse(AdBlockEngine.shouldBlockUrl("https://www.mk.co.kr/news/it/11223344"))
    assertFalse(AdBlockEngine.shouldBlockUrl("https://www.quantamagazine.org/assets/hero.jpg"))
    assertFalse(AdBlockEngine.shouldBlockUrl("https://arxiv.org/abs/2612.00001"))
    assertFalse(AdBlockEngine.shouldBlockUrl("https://znews.zlog.pe.kr/"))
    assertFalse(AdBlockEngine.shouldBlockUrl("https://t1.daumcdn.net/news/202612/20/photo.jpg"))
    assertFalse(AdBlockEngine.shouldBlockUrl("https://ssl.pstatic.net/static/news/logo.png"))
    assertFalse(AdBlockEngine.shouldBlockUrl("javascript:void(0)"))
    assertFalse(AdBlockEngine.shouldBlockUrl(""))
  }

  @Test
  fun blocksUnsolicitedAndAdPopupsWhenAdBlockIsEnabled() {
    // Script-opened popup without user gesture -> blocked
    assertTrue(
      AdBlockEngine.shouldBlockPopup(
        popupUrl = "https://www.example.com/news",
        isUserGesture = false,
        adBlockEnabled = true,
      ),
    )
    // User-clicked link that points to an ad domain -> blocked
    assertTrue(
      AdBlockEngine.shouldBlockPopup(
        popupUrl = "https://ad.chosun.com/click?id=1",
        isUserGesture = true,
        adBlockEnabled = true,
      ),
    )
    // Legitimate user-clicked popup link -> allowed
    assertFalse(
      AdBlockEngine.shouldBlockPopup(
        popupUrl = "https://www.quantamagazine.org/story/",
        isUserGesture = true,
        adBlockEnabled = true,
      ),
    )
    // Everything allowed when user explicitly disables ad-block
    assertFalse(
      AdBlockEngine.shouldBlockPopup(
        popupUrl = "https://ad.chosun.com/click?id=1",
        isUserGesture = false,
        adBlockEnabled = false,
      ),
    )
  }
}
