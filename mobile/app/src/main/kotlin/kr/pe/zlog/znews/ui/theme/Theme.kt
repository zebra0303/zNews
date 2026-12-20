package kr.pe.zlog.znews.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val DarkColorScheme = darkColorScheme(
  primary = IndigoPrimaryDark,
  onPrimary = Color(0xFF09090B),
  primaryContainer = IndigoPrimaryContainerDark,
  onPrimaryContainer = Color(0xFFE0E7FF),
  background = ZincBackgroundDark,
  onBackground = ZincOnSurfaceDark,
  surface = ZincSurfaceDark,
  onSurface = ZincOnSurfaceDark,
  surfaceVariant = Color(0xFF27272A),
  onSurfaceVariant = ZincOnSurfaceVariantDark,
  outlineVariant = ZincOutlineDark,
)

private val LightColorScheme = lightColorScheme(
  primary = IndigoPrimaryLight,
  onPrimary = Color.White,
  primaryContainer = IndigoPrimaryContainerLight,
  onPrimaryContainer = Color(0xFF312E81),
  background = ZincBackgroundLight,
  onBackground = ZincOnSurfaceLight,
  surface = ZincSurfaceLight,
  onSurface = ZincOnSurfaceLight,
  surfaceVariant = Color(0xFFF4F4F5),
  onSurfaceVariant = ZincOnSurfaceVariantLight,
  outlineVariant = ZincOutlineLight,
)

@Composable
fun ZNewsTheme(
  darkTheme: Boolean = isSystemInDarkTheme(),
  content: @Composable () -> Unit,
) {
  MaterialTheme(
    colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme,
    typography = Typography,
    content = content,
  )
}
