# zNews Mobile (`./mobile`) Implementation Plan

**Goal:** Build a native Kotlin + Jetpack Compose dual-WebView Android app in `./mobile` wrapping `https://znews.zlog.pe.kr/` (`zNews` tab + `뉴스 조회` tab with mini toolbar and `target="_blank"` interception) and produce an installable Android Debug APK (`app-debug.apk`) plus Release signing support.

**Spec:** `docs/superpowers/specs/2026-12-20-mobile-android-webview-design.md`

**Tech Stack:** Kotlin, Jetpack Compose, Material 3, Android Gradle Plugin (AGP), Gradle Kotlin DSL, `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`, JUnit 4, OpenJDK 17.

---

### Task 1: Root Repo Isolation & Android Project Scaffolding (`./mobile`)
- Update root `.gitignore`, `.prettierignore`, `eslint.config.mjs`, and `tsconfig.json` to ignore `mobile/` build artifacts & sources so web tooling stays fast and clean.
- Scaffold `./mobile` using `android create empty-activity --name="zNews" --application-id="kr.pe.zlog.znews" --namespace="kr.pe.zlog.znews" --min-sdk=26 --output=./mobile` (or clean Gradle Kotlin DSL project matching installed SDK 36 + JDK 17).
- Configure `mobile/app/build.gradle.kts` with Material Icons Extended (`androidx.compose.material:material-icons-extended`), optional `keystore.properties` / env-var Release signing config, `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`.
- Configure `mobile/app/src/main/AndroidManifest.xml` with `INTERNET`, `usesCleartextTraffic="true"`, `configChanges`, and custom `zN` adaptive launcher icon (`ic_launcher`).

### Task 2: Pure Kotlin URL Router & Back Navigation Logic (TDD)
- Write failing JUnit tests in `mobile/app/src/test/java/kr/pe/zlog/znews/routing/UrlRouterTest.kt` covering:
  - `routeFromZNews`: `https://znews.zlog.pe.kr/`, `https://znews.zlog.pe.kr/admin`, uppercase host -> `KEEP_IN_ZNEWS`
  - `routeFromZNews`: external news URLs (`https://www.quantamagazine.org/...`, `http://arxiv.org/abs/...`, `https://news.google.com/rss/articles/...`) -> `OPEN_IN_ARTICLE_VIEWER`
  - `routeFromZNews` & `routeFromArticleViewer`: `mailto:`, `tel:`, `intent:` -> `OPEN_EXTERNAL_INTENT`; `javascript:`, `file:`, `content:`, `data:`, empty -> `BLOCK`
  - `extractDisplayHost`: strips `www.`, handles malformed/null URLs gracefully
  - `resolveBackAction`: all 4 `(tab, zNewsCanGoBack, articleCanGoBack)` states
- Implement `mobile/app/src/main/java/kr/pe/zlog/znews/routing/UrlRouter.kt` and verify `./gradlew testDebugUnitTest` passes.

### Task 3: Dual WebView Factory & Compose UI (`ArticleTopBar`, `ZNewsMobileApp`, `MainActivity`)
- Implement `mobile/app/src/main/java/kr/pe/zlog/znews/webview/WebViewFactory.kt`:
  - Configures both `zNewsWebView` and `articleWebView` with JS, DOM storage, Safe Browsing, disabled file/content access, third-party cookies for redirects, `setSupportMultipleWindows(true)`, and transient transport WebView interception in `onCreateWindow`.
  - Reports page title, URL, progress, `canGoBack`, `canGoForward`, and main-frame error state via callbacks.
- Implement `mobile/app/src/main/java/kr/pe/zlog/znews/ui/theme/Theme.kt`, `ArticleTopBar.kt`, and `ZNewsMobileApp.kt`:
  - Bottom `NavigationBar` (`zNews` / `뉴스 조회`), persistent dual `AndroidView` WebViews toggled via `View.VISIBLE` / `View.GONE`, `ArticleTopBar` with title/domain + Back/Forward/Reload/Open External/Share + `2dp` progress bar, empty state for `뉴스 조회`, error retry overlay, and `BackHandler` wired to `UrlRouter.resolveBackAction`.
- Implement `MainActivity.kt` managing WebView lifecycle (`onResume`, `onPause`, `onDestroy`) and `enableEdgeToEdge()`.

### Task 4: One-Command APK Build Script, Documentation & Full Verification
- Add executable `mobile/build-apk.sh` (auto-detecting Homebrew `openjdk@17` and `~/Library/Android/sdk`, supporting `debug` and `release` modes) and `mobile/README.md`.
- Run `./mobile/build-apk.sh debug` and verify:
  - `./gradlew testDebugUnitTest` passes (0 failures)
  - `mobile/app/build/outputs/apk/debug/app-debug.apk` is built and valid
- Run all root web gates (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`) to confirm zero regression.
- Commit cleanly (passing Husky pre-commit) and push to `https://github.com/zebra0303/zNews`.
