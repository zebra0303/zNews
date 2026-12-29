package kr.pe.zlog.znews.ui.theme

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

fun buildZNewsColorScheme(
  colorTheme: AppColorTheme,
  darkTheme: Boolean,
): ColorScheme {
  val accent = if (darkTheme) colorTheme.dark else colorTheme.light
  return if (darkTheme) {
    darkColorScheme(
      primary = accent.primary,
      onPrimary = accent.onPrimary,
      primaryContainer = accent.primaryContainer,
      onPrimaryContainer = accent.onPrimaryContainer,
      background = ZincBackgroundDark,
      onBackground = ZincOnSurfaceDark,
      surface = ZincSurfaceDark,
      onSurface = ZincOnSurfaceDark,
      surfaceVariant = Color(0xFF27272A),
      onSurfaceVariant = ZincOnSurfaceVariantDark,
      outlineVariant = ZincOutlineDark,
    )
  } else {
    lightColorScheme(
      primary = accent.primary,
      onPrimary = accent.onPrimary,
      primaryContainer = accent.primaryContainer,
      onPrimaryContainer = accent.onPrimaryContainer,
      background = ZincBackgroundLight,
      onBackground = ZincOnSurfaceLight,
      surface = ZincSurfaceLight,
      onSurface = ZincOnSurfaceLight,
      surfaceVariant = Color(0xFFF4F4F5),
      onSurfaceVariant = ZincOnSurfaceVariantLight,
      outlineVariant = ZincOutlineLight,
    )
  }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
  is Activity -> this
  is ContextWrapper -> baseContext.findActivity()
  else -> null
}

@Composable
fun ZNewsTheme(
  colorTheme: AppColorTheme = AppColorTheme.DEFAULT,
  themeMode: AppThemeMode = AppThemeMode.DEFAULT,
  content: @Composable () -> Unit,
) {
  val systemDark = isSystemInDarkTheme()
  val darkTheme = when (themeMode) {
    AppThemeMode.DARK -> true
    AppThemeMode.LIGHT -> false
    AppThemeMode.SYSTEM -> systemDark
  }

  val view = LocalView.current
  if (!view.isInEditMode) {
    SideEffect {
      val window = view.context.findActivity()?.window ?: return@SideEffect
      val insetsController = WindowCompat.getInsetsController(window, view)
      insetsController.isAppearanceLightStatusBars = !darkTheme
      insetsController.isAppearanceLightNavigationBars = !darkTheme
    }
  }

  MaterialTheme(
    colorScheme = buildZNewsColorScheme(colorTheme = colorTheme, darkTheme = darkTheme),
    typography = Typography,
    content = content,
  )
}
