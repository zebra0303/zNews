package kr.pe.zlog.znews.webview

import kr.pe.zlog.znews.routing.UrlRouter

/**
 * Lightweight, zero-dependency network & cosmetic ad blocker for the in-app Article WebView.
 * Covers major global and Korean news ad/tracker networks without blocking legitimate news content.
 */
object AdBlockEngine {

  private val BLOCKED_EXACT_OR_SUFFIX_HOSTS: Set<String> = setOf(
    // Global ad & tracker networks
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "adservice.google.com",
    "adservice.google.co.kr",
    "fundingchoicesmessages.google.com",
    "taboola.com",
    "outbrain.com",
    "criteo.com",
    "criteo.net",
    "pubmatic.com",
    "rubiconproject.com",
    "openx.net",
    "adnxs.com",
    "amazon-adsystem.com",
    "casalemedia.com",
    "moatads.com",
    "adsafeprotected.com",
    "scorecardresearch.com",
    "quantserve.com",
    "teads.tv",
    "mgid.com",
    "revcontent.com",
    "sharethrough.com",
    "indexww.com",
    "33across.com",
    "lijit.com",
    "bidswitch.net",
    "media.net",
    "smartadserver.com",
    "yieldmo.com",
    "triplelift.com",
    "spotxchange.com",
    "adroll.com",
    "adsrvr.org",
    "rlcdn.com",
    "bluekai.com",
    "krxd.net",
    "demdex.net",
    "omtrdc.net",
    "chartbeat.net",
    "ping.chartbeat.net",
    "hotjar.com",
    "clarity.ms",
    "facebook.net",

    // Korean news ad & native recommendation networks
    "dable.io",
    "adfit.kakao.com",
    "ad.daum.net",
    "adcr.naver.com",
    "siape.veta.naver.com",
    "mobon.net",
    "mediacategory.com",
    "enliple.com",
    "widerplanet.com",
    "realclick.co.kr",
    "opap.co.kr",
    "adplex.co.kr",
    "adop.cc",
    "admaru.com",
    "admaru.net",
    "targetinggates.com",
    "exelbid.com",
    "tenping.kr",
    "popin.cc",
    "cauly.co.kr",
    "acecounter.com",
    "recopick.com",
    "adinc.kr",
    "adnmore.co.kr",
    "interworksmedia.co.kr",
    "netinsight.co.kr",
    "keywordsconnect.com",
    "ad4989.co.kr",
    "adbay.co.kr",
    "byapps.co.kr",
    "admixer.co.kr",
    "priel.co.kr",
    "ad.chosun.com",
    "ad.hankyung.com",
    "ad.mk.co.kr",
    "ad.khan.co.kr",
    "ad.donga.com",
    "ad.joongang.co.kr",
    "ad.mt.co.kr",
    "ad.hani.co.kr",
    "ad.etnews.com",
    "ad.zdnet.co.kr",
    "ad.yna.co.kr",
    "ad.sbs.co.kr",
    "ad.imbc.com",
    "ad.jtbc.co.kr",
    "ads.khan.co.kr",
    "ads.mk.co.kr",
    "ads.chosun.com",
  )

  private val BLOCKED_HOST_PATH_PREFIXES: List<Pair<String, String>> = listOf(
    "t1.daumcdn.net" to "/kas/",
    "t1.daumcdn.net" to "/adfit/",
    "ssl.pstatic.net" to "/adimg",
    "ssl.pstatic.net" to "/tveta/",
    "s.pstatic.net" to "/static/ads/",
    "cdn.jsdelivr.net" to "/npm/prebid",
  )

  /**
   * Returns true if a sub-resource URL belongs to a known ad/tracker domain or path.
   * Callers should never pass main-frame document navigations here.
   */
  fun shouldBlockUrl(rawUrl: String): Boolean {
    if (rawUrl.isBlank()) return false
    val uri = UrlRouter.parseSafeUri(rawUrl) ?: return false
    val scheme = uri.scheme?.lowercase() ?: return false
    if (scheme != "http" && scheme != "https") return false

    val host = uri.host?.lowercase()?.trimEnd('.') ?: return false
    if (host.isEmpty()) return false

    if (matchesBlockedHost(host)) return true

    val path = uri.rawPath?.lowercase().orEmpty()
    if (path.isNotEmpty()) {
      for ((ruleHost, pathPrefix) in BLOCKED_HOST_PATH_PREFIXES) {
        if (host == ruleHost && path.startsWith(pathPrefix)) {
          return true
        }
      }
    }

    return false
  }

  /**
   * Decides whether a new-window popup opened from an article page should be blocked.
   * Unsolicited (non-user-gesture) popups and known ad destinations are blocked when ad-block is on.
   */
  fun shouldBlockPopup(
    popupUrl: String?,
    isUserGesture: Boolean,
    adBlockEnabled: Boolean,
  ): Boolean {
    if (!adBlockEnabled) return false
    if (!isUserGesture) return true
    if (popupUrl.isNullOrBlank()) return false
    return shouldBlockUrl(popupUrl)
  }

  private fun matchesBlockedHost(host: String): Boolean {
    var candidate = host
    while (true) {
      if (BLOCKED_EXACT_OR_SUFFIX_HOSTS.contains(candidate)) {
        return true
      }
      val dotIdx = candidate.indexOf('.')
      if (dotIdx < 0 || dotIdx == candidate.length - 1) {
        return false
      }
      candidate = candidate.substring(dotIdx + 1)
    }
  }

  /**
   * Injects a targeted cosmetic CSS stylesheet to collapse leftover ad slots,
   * sticky/floating banners, and native recommendation widgets without hiding article content.
   */
  val COSMETIC_CLEANUP_JS: String = """
    (function() {
      try {
        var STYLE_ID = 'znews-adblock-cosmetic';
        if (document.getElementById(STYLE_ID)) return;
        var css = [
          'ins.adsbygoogle,',
          '.adsbygoogle,',
          '[id^="google_ads_iframe"],',
          '[id^="div-gpt-ad"],',
          '[id*="taboola"], .taboola, .trc_related_container,',
          '.OUTBRAIN, [data-widget-id*="outbrain"],',
          '[id*="dablewidget"], [class*="dablewidget"], [class*="dable_widget"], [data-widget_id][class*="dable"],',
          '[class*="kakao_ad_area"], ins.kakao_ad_area, [id*="adfit"],',
          '[id*="mobon"], [class*="mobon"],',
          '[class*="ad_banner"], [class*="ad-banner"], [id*="ad_banner"], [id*="ad-banner"],',
          '[class*="ad_wrap"], [class*="ad-wrap"], [id*="ad_wrap"], [id*="ad-wrap"],',
          '[class*="ad_box"], [class*="ad-box"], [id*="ad_box"], [id*="ad-box"],',
          '[class*="ad_area"], [class*="ad-area"], [id*="ad_area"], [id*="ad-area"],',
          '[class*="floating_ad"], [class*="floating-ad"], [class*="sticky_ad"], [class*="sticky-ad"],',
          '[class*="bottom_ad"], [class*="bottom-ad"], [class*="top_ad"], [class*="top-ad"],',
          'iframe[src*="doubleclick.net"],',
          'iframe[src*="googlesyndication.com"],',
          'iframe[src*="dable.io"],',
          'iframe[src*="adop.cc"],',
          'iframe[src*="mobon.net"],',
          'iframe[src*="adfit.kakao.com"],',
          'iframe[src*="criteo."],',
          'iframe[src*="taboola.com"],',
          'iframe[src*="outbrain.com"]',
          '{ display: none !important; visibility: hidden !important; height: 0 !important; min-height: 0 !important; max-height: 0 !important; overflow: hidden !important; margin: 0 !important; padding: 0 !important; pointer-events: none !important; }'
        ].join('\n');
        var style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
      } catch (e) {}
    })();
  """.trimIndent()
}
