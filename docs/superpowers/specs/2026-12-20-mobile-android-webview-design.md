# zNews Mobile (`./mobile`) — Dual-WebView Android APK Design Spec

- **Date**: 2026-12-20
- **Status**: Approved
- **Platform**: Native Android (Kotlin, Jetpack Compose, Material 3, Gradle Kotlin DSL)
- **Target Web App**: `https://znews.zlog.pe.kr/`

---

## 1. Overview & Goals

Create a lightweight native Android application in `./mobile` that wraps `https://znews.zlog.pe.kr/` using **two persistent WebViews**:
1. **`zNews` WebView (Tab 1)**: Displays the zNews personalized news feed and `/admin` screen while keeping scroll position, DOM state, and IndexedDB storage alive in memory.
2. **`뉴스 조회` WebView (Tab 2)**: Displays external news articles clicked from `zNews` inside the app—without launching an external browser—accompanied by a compact mini toolbar (title/host, back, forward, reload, open in external browser, share) and loading progress bar.

Provide a one-command build script (`./mobile/build-apk.sh`) capable of producing an installable Debug APK (`app-debug.apk`) and supporting signed Release APK builds (`app-release.apk`).

---

## 2. Project Identity & Isolation

- **Directory**: `./mobile/`
- **Application ID / Namespace**: `kr.pe.zlog.znews`
- **App Name**: `zNews`
- **SDK Targets**: `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26` (Android 8.0+)
- **Root Repo Isolation**:
  - Root `.gitignore` ignores `mobile/.gradle/`, `mobile/build/`, `mobile/app/build/`, `mobile/local.properties`, `mobile/keystore.properties`, `mobile/*.jks`, `mobile/*.keystore`.
  - Root `eslint.config.mjs`, `.prettierignore`, and `tsconfig.json` ignore `mobile/` so web lint/format/typecheck/build remain unaffected.

---

## 3. Architecture & Module Structure

```text
mobile/
├── settings.gradle.kts
├── build.gradle.kts
├── gradle.properties
├── gradle/
│   ├── libs.versions.toml
│   └── wrapper/
├── gradlew / gradlew.bat
├── build-apk.sh
├── README.md
└── app/
    ├── build.gradle.kts
    └── src/
        ├── main/
        │   ├── AndroidManifest.xml
        │   ├── res/
        │   │   ├── drawable/ic_launcher_background.xml
        │   │   ├── drawable/ic_launcher_foreground.xml
        │   │   ├── mipmap-anydpi-v26/ic_launcher.xml
        │   │   ├── mipmap-anydpi-v26/ic_launcher_round.xml
        │   │   └── values/{strings.xml,themes.xml}
        │   └── java/kr/pe/zlog/znews/
        │       ├── MainActivity.kt
        │       ├── routing/
        │       │   └── UrlRouter.kt          # Pure Kotlin URL routing, scheme guard, host formatter & back-navigation decision
        │       ├── webview/
        │       │   └── WebViewFactory.kt     # Configured zNews & article WebViews, onCreateWindow transport interception
        │       └── ui/
        │           ├── theme/Theme.kt        # Material 3 light/dark theme matching zNews indigo/zinc palette
        │           ├── ArticleTopBar.kt      # Compact toolbar for 뉴스 조회 tab
        │           └── ZNewsMobileApp.kt     # Bottom NavigationBar, persistent dual-WebView host, error overlay, BackHandler
        └── test/java/kr/pe/zlog/znews/
            └── routing/
                └── UrlRouterTest.kt          # JUnit 4 unit tests
```

---

## 4. Dual-WebView Lifecycle & URL Routing

### 4.1 Persistent WebView Mounting
- Both `zNewsWebView` and `articleWebView` are created once inside `MainActivity` / `remember`ed across tab switches and kept mounted simultaneously inside a Compose `Box(Modifier.fillMaxSize())`.
- Tab switching toggles only `view.visibility = if (isSelected) View.VISIBLE else View.GONE`. Neither WebView is destroyed or reloaded when switching tabs.
- `MainActivity` declares `android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden"` so screen rotation never resets WebView state or scroll position.
- `MainActivity` forwards `onResume()` / `onPause()` to both WebViews and calls `destroy()` cleanly in `onDestroy()`.

### 4.2 Intercepting `target="_blank"` & External Links
- In `zNews`, article cards render `<a href={url} target="_blank" rel="noopener noreferrer" onClick={recordArticleClick}>`.
- `zNewsWebView` enables `settings.setSupportMultipleWindows(true)` and installs a `WebChromeClient.onCreateWindow` handler:
  1. Allocates a lightweight transient transport `WebView` with a `WebViewClient` whose `shouldOverrideUrlLoading` extracts the clicked URL, routes it via `UrlRouter.routeFromZNews(url)`, and destroys the transient `WebView` immediately.
  2. Attaches the transport `WebView` to `resultMsg.obj as WebView.WebViewTransport` and calls `resultMsg.sendToTarget()`.
  3. Because the click originates in `zNewsWebView`, the web app's React `onClick` handler fires normally (recording IndexedDB click history, recomputing Time-Decay scores, and triggering dynamic searches) while the external article opens immediately in `articleWebView` on Tab 2.
- `zNewsWebView`'s `WebViewClient.shouldOverrideUrlLoading` applies the same `UrlRouter.routeFromZNews(url)` for same-tab navigations.
- `articleWebView` also handles `onCreateWindow` via a transient transport `WebView` so `target="_blank"` links inside external articles stay inside `articleWebView` instead of failing silently.

### 4.3 Pure Routing Rules (`UrlRouter.kt`)
- `ZNEWS_HOME_URL = "https://znews.zlog.pe.kr/"`
- `ZNEWS_HOST = "znews.zlog.pe.kr"`
- `UrlRouter.routeFromZNews(rawUrl: String): ZNewsRoute`:
  - `http` / `https` with host matching `znews.zlog.pe.kr` (case-insensitive) → `KEEP_IN_ZNEWS`
  - Any other `http` / `https` URL → `OPEN_IN_ARTICLE_VIEWER`
  - External action schemes (`mailto`, `tel`, `sms`, `intent`, `market`) → `OPEN_EXTERNAL_INTENT`
  - Dangerous / unsupported schemes (`javascript`, `file`, `content`, `data`, blank/malformed) → `BLOCK`
- `UrlRouter.routeFromArticleViewer(rawUrl: String): ArticleRoute`:
  - Any `http` / `https` URL → `KEEP_IN_ARTICLE_VIEWER`
  - External action schemes (`mailto`, `tel`, `sms`, `intent`, `market`) → `OPEN_EXTERNAL_INTENT`
  - Dangerous / unsupported schemes (`javascript`, `file`, `content`, `data`, blank/malformed) → `BLOCK`
- `UrlRouter.extractDisplayHost(rawUrl: String?): String`: strips `www.` prefix and returns clean hostname (or empty string if invalid).
- `UrlRouter.resolveBackAction(currentTab, zNewsCanGoBack, articleCanGoBack): BackAction`:
  - `ARTICLE_VIEWER` + `articleCanGoBack` → `GO_BACK_ARTICLE`
  - `ARTICLE_VIEWER` + `!articleCanGoBack` → `SWITCH_TO_ZNEWS`
  - `ZNEWS` + `zNewsCanGoBack` → `GO_BACK_ZNEWS`
  - `ZNEWS` + `!zNewsCanGoBack` → `EXIT_APP`

---

## 5. UI, Navigation, Error Handling & Security

- **Bottom `NavigationBar`**:
  - Tab 1: **`zNews`** — shows `zNewsWebView` edge-to-edge (respecting status bar insets) with no extra top chrome. Re-tapping `zNews` while active scrolls `zNewsWebView` to `(0, 0)`.
  - Tab 2: **`뉴스 조회`** — shows `ArticleTopBar` + `articleWebView` (or an empty state prompting the user to select an article from `zNews` when no article has been opened yet).
- **`ArticleTopBar`** (visible only on `뉴스 조회` tab):
  - Displays current page title (1-line ellipsized) and host domain (`extractDisplayHost`), plus icon buttons for **Back**, **Forward**, **Reload**, **Open in External Browser** (`Intent.ACTION_VIEW`), and **Share** (`Intent.ACTION_SEND`).
  - Displays a `2dp` `LinearProgressIndicator` at the bottom edge while `progress in 1..99`.
- **Error Overlay**: When `onReceivedError` fires for `request.isForMainFrame == true`, show an inline retry card (`"페이지를 불러올 수 없습니다"` + error summary + `"다시 시도"` button) over the affected WebView.
- **Security**:
  - `zNewsWebView` loads HTTPS `https://znews.zlog.pe.kr/`.
  - `allowFileAccess = false`, `allowContentAccess = false`, `safeBrowsingEnabled = true`, `javaScriptEnabled = true`, `domStorageEnabled = true`, third-party cookies enabled on `articleWebView` for Google News redirects, `mixedContentMode = MIXED_CONTENT_COMPATIBILITY_MODE`.
  - `android:usesCleartextTraffic="true"` is enabled solely to avoid `ERR_CLEARTEXT_NOT_PERMITTED` when external news links (`http://arxiv.org/...`, legacy publishers) initiate HTTP→HTTPS redirects.

---

## 6. Build, Signing & Verification

- **Debug APK**: `./mobile/build-apk.sh debug` (auto-detects Homebrew `openjdk@17` and `~/Library/Android/sdk`, runs `./gradlew testDebugUnitTest assembleDebug`, outputs `mobile/app/build/outputs/apk/debug/app-debug.apk`).
- **Release APK**: `mobile/app/build.gradle.kts` reads optional `mobile/keystore.properties` or environment variables (`KEYSTORE_PATH`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) to configure release signing cleanly without hardcoding secrets.
- **Verification Gates**:
  1. `./gradlew testDebugUnitTest` (all JUnit unit tests pass)
  2. `./gradlew assembleDebug` (real `app-debug.apk` built and verified present/non-empty)
  3. Root web gates (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`) remain 100% green.
