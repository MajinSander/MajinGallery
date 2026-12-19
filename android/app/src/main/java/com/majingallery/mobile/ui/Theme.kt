package com.majingallery.mobile.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object Majin {
    val Bg = Color(0xFF0E0D12)
    val Surface = Color(0xFF17161D)
    val SurfaceHi = Color(0xFF221F2A)
    val Line = Color(0x14FFFFFF)
    val Pink = Color(0xFFFF5FCF)
    val PinkDeep = Color(0xFFB4238F)
    val Violet = Color(0xFF8B7BFF)
    val Gold = Color(0xFFF5C542)
    val Ok = Color(0xFF3DDC84)
    val Text = Color(0xFFF2F1F5)
    val Muted = Color(0xFFA19FAD)
    val Faint = Color(0xFF6F6C7B)
    val Glow = Brush.linearGradient(listOf(Pink, Violet))
}

private val scheme = darkColorScheme(
    primary = Majin.Pink,
    onPrimary = Color(0xFF2A0020),
    primaryContainer = Majin.PinkDeep,
    onPrimaryContainer = Color.White,
    secondary = Majin.Violet,
    onSecondary = Color(0xFF130A3D),
    background = Majin.Bg,
    onBackground = Majin.Text,
    surface = Majin.Surface,
    onSurface = Majin.Text,
    surfaceVariant = Majin.SurfaceHi,
    onSurfaceVariant = Majin.Muted,
    surfaceContainer = Majin.Surface,
    surfaceContainerHigh = Majin.SurfaceHi,
    surfaceContainerLow = Majin.Bg,
    outline = Majin.Faint,
    outlineVariant = Majin.Line,
)

private val base = Typography()
private val typography = Typography(
    displaySmall = base.displaySmall.copy(fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp),
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.3).sp),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.Bold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold),
    labelSmall = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp),
)

@Composable
fun MajinTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, typography = typography, content = content)
}
