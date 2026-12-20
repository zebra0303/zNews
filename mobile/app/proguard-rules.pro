# Keep Android WebView & Compose defaults safe for release builds
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
