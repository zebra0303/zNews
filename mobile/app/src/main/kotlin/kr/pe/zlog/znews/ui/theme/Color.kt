package kr.pe.zlog.znews.ui.theme

import androidx.compose.ui.graphics.Color

val ZincBackgroundLight = Color(0xFFFAF9F6)
val ZincSurfaceLight = Color(0xFFFFFFFF)
val ZincOnSurfaceLight = Color(0xFF18181B)
val ZincOnSurfaceVariantLight = Color(0xFF57534E)
val ZincOutlineLight = Color(0xFFE7E5E0)

val ZincBackgroundDark = Color(0xFF0B0C0F)
val ZincSurfaceDark = Color(0xFF12141A)
val ZincOnSurfaceDark = Color(0xFFF4F4F5)
val ZincOnSurfaceVariantDark = Color(0xFFA1A1AA)
val ZincOutlineDark = Color(0xFF23262F)

data class ThemeAccentPalette(
  val primary: Color,
  val onPrimary: Color,
  val primaryContainer: Color,
  val onPrimaryContainer: Color,
)

/**
 * Mirrors web `ColorThemeId` palettes in `src/app/globals.css` & `src/domain/theme.ts`.
 */
enum class AppColorTheme(
  val id: String,
  val light: ThemeAccentPalette,
  val dark: ThemeAccentPalette,
) {
  INDIGO(
    id = "indigo",
    light = ThemeAccentPalette(
      primary = Color(0xFF4F46E5),
      onPrimary = Color.White,
      primaryContainer = Color(0xFFE0E7FF),
      onPrimaryContainer = Color(0xFF312E81),
    ),
    dark = ThemeAccentPalette(
      primary = Color(0xFF818CF8),
      onPrimary = Color(0xFF09090B),
      primaryContainer = Color(0xFF312E81),
      onPrimaryContainer = Color(0xFFE0E7FF),
    ),
  ),
  OCEAN(
    id = "ocean",
    light = ThemeAccentPalette(
      primary = Color(0xFF0284C7),
      onPrimary = Color.White,
      primaryContainer = Color(0xFFE0F2FE),
      onPrimaryContainer = Color(0xFF075985),
    ),
    dark = ThemeAccentPalette(
      primary = Color(0xFF38BDF8),
      onPrimary = Color(0xFF082F49),
      primaryContainer = Color(0xFF0C4A6E),
      onPrimaryContainer = Color(0xFFE0F2FE),
    ),
  ),
  EMERALD(
    id = "emerald",
    light = ThemeAccentPalette(
      primary = Color(0xFF059669),
      onPrimary = Color.White,
      primaryContainer = Color(0xFFD1FAE5),
      onPrimaryContainer = Color(0xFF065F46),
    ),
    dark = ThemeAccentPalette(
      primary = Color(0xFF34D399),
      onPrimary = Color(0xFF022C22),
      primaryContainer = Color(0xFF064E3B),
      onPrimaryContainer = Color(0xFFD1FAE5),
    ),
  ),
  AMBER(
    id = "amber",
    light = ThemeAccentPalette(
      primary = Color(0xFFD97706),
      onPrimary = Color.White,
      primaryContainer = Color(0xFFFEF3C7),
      onPrimaryContainer = Color(0xFF92400E),
    ),
    dark = ThemeAccentPalette(
      primary = Color(0xFFFBBF24),
      onPrimary = Color(0xFF451A03),
      primaryContainer = Color(0xFF78350F),
      onPrimaryContainer = Color(0xFFFEF3C7),
    ),
  ),
  ROSE(
    id = "rose",
    light = ThemeAccentPalette(
      primary = Color(0xFFE11D48),
      onPrimary = Color.White,
      primaryContainer = Color(0xFFFFE4E6),
      onPrimaryContainer = Color(0xFF9F1239),
    ),
    dark = ThemeAccentPalette(
      primary = Color(0xFFFB7185),
      onPrimary = Color(0xFF4C0519),
      primaryContainer = Color(0xFF881337),
      onPrimaryContainer = Color(0xFFFFE4E6),
    ),
  ),
  SLATE(
    id = "slate",
    light = ThemeAccentPalette(
      primary = Color(0xFF334155),
      onPrimary = Color.White,
      primaryContainer = Color(0xFFE2E8F0),
      onPrimaryContainer = Color(0xFF0F172A),
    ),
    dark = ThemeAccentPalette(
      primary = Color(0xFF94A3B8),
      onPrimary = Color(0xFF020617),
      primaryContainer = Color(0xFF1E293B),
      onPrimaryContainer = Color(0xFFF1F5F9),
    ),
  );

  companion object {
    val DEFAULT: AppColorTheme = INDIGO

    fun fromIdOrNull(raw: String?): AppColorTheme? {
      val normalized = raw?.trim()?.lowercase() ?: return null
      return entries.firstOrNull { it.id == normalized }
    }

    fun fromId(raw: String?): AppColorTheme = fromIdOrNull(raw) ?: DEFAULT
  }
}

/**
 * Mirrors web `ThemeMode` (`system` | `light` | `dark`) in `src/domain/theme.ts`.
 */
enum class AppThemeMode(val id: String) {
  SYSTEM("system"),
  LIGHT("light"),
  DARK("dark");

  companion object {
    val DEFAULT: AppThemeMode = SYSTEM

    fun fromIdOrNull(raw: String?): AppThemeMode? {
      val normalized = raw?.trim()?.lowercase() ?: return null
      return entries.firstOrNull { it.id == normalized }
    }

    fun fromId(raw: String?): AppThemeMode = fromIdOrNull(raw) ?: DEFAULT
  }
}
