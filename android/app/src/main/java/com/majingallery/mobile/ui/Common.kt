package com.majingallery.mobile.ui

import android.graphics.Bitmap
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.palette.graphics.Palette
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import com.majingallery.mobile.data.Repository
import com.majingallery.mobile.data.Shot
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

val LocalRepo = staticCompositionLocalOf<Repository> { error("Sin repositorio") }

private val es = Locale.forLanguageTag("es-ES")
private val dayFmt = SimpleDateFormat("EEEE, d 'de' MMMM", es)
private val dayYearFmt = SimpleDateFormat("EEEE, d 'de' MMMM 'de' yyyy", es)
private val longFmt = SimpleDateFormat("d 'de' MMMM 'de' yyyy, HH:mm", es)
private val shortFmt = SimpleDateFormat("d MMM yyyy", es)

fun String.cap() = replaceFirstChar { it.titlecase(es) }

fun dayKey(t: Long): Int {
    val c = Calendar.getInstance().apply { timeInMillis = t }
    return c.get(Calendar.YEAR) * 1000 + c.get(Calendar.DAY_OF_YEAR)
}

fun dayLabel(t: Long): String {
    val today = dayKey(System.currentTimeMillis())
    val k = dayKey(t)
    val sameYear = k / 1000 == today / 1000
    return when {
        k == today -> "Hoy"
        k == dayKey(System.currentTimeMillis() - 86_400_000) -> "Ayer"
        sameYear -> dayFmt.format(Date(t)).cap()
        else -> dayYearFmt.format(Date(t)).cap()
    }
}

fun longDate(t: Long) = longFmt.format(Date(t))
fun shortDate(t: Long) = shortFmt.format(Date(t))

fun relative(t: Long): String {
    val days = ((System.currentTimeMillis() - t) / 86_400_000L).toInt()
    return when {
        days <= 0 -> "hoy"
        days == 1 -> "ayer"
        days < 30 -> "hace $days días"
        days < 365 -> "hace ${days / 30} ${if (days / 30 == 1) "mes" else "meses"}"
        else -> shortDate(t)
    }
}

fun bytes(n: Long): String {
    if (n <= 0) return "0 B"
    val u = listOf("B", "KB", "MB", "GB", "TB")
    var v = n.toDouble()
    var i = 0
    while (v >= 1024 && i < u.size - 1) { v /= 1024; i++ }
    return if (v < 10 && i > 0) String.format(es, "%.1f %s", v, u[i]) else String.format(es, "%.0f %s", v, u[i])
}

fun plural(n: Int, one: String, many: String) = "$n ${if (n == 1) one else many}"

/** Color dominante y vivo de una imagen (portada o arte de Steam), para teñir la pantalla del juego. */
@Composable
fun rememberAccent(model: Any?, fallback: Color = Majin.Pink): Color {
    val context = LocalContext.current
    var color by remember(model) { mutableStateOf(fallback) }
    LaunchedEffect(model) {
        if (model == null) return@LaunchedEffect
        val req = ImageRequest.Builder(context).data(model).allowHardware(false).size(160).build()
        val res = SingletonImageLoader.get(context).execute(req)
        if (res is SuccessResult) {
            val bmp: Bitmap = res.image.toBitmap()
            val p = Palette.from(bmp).maximumColorCount(16).generate()
            val sw = p.vibrantSwatch ?: p.lightVibrantSwatch ?: p.dominantSwatch
            if (sw != null) color = Color(sw.rgb)
        }
    }
    return color
}

@Composable
fun Pill(text: String, modifier: Modifier = Modifier, color: Color = Color.Black.copy(alpha = 0.55f), content: Color = Color.White) {
    Box(modifier.clip(RoundedCornerShape(50)).background(color).padding(horizontal = 8.dp, vertical = 3.dp)) {
        Text(text, color = content, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
fun HdrBadge(modifier: Modifier = Modifier) {
    Box(
        modifier
            .clip(RoundedCornerShape(5.dp))
            .background(Brush.linearGradient(listOf(Color(0xFFFFD86B), Color(0xFFF59E42))))
            .padding(horizontal = 5.dp, vertical = 1.dp),
    ) { Text("HDR", color = Color(0xFF2B1600), fontSize = 9.sp, fontWeight = FontWeight.Black, letterSpacing = 0.5.sp) }
}

/** Miniatura de captura con selección múltiple (pulsación larga) y marcas de HDR y favorito. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ShotTile(
    shot: Shot,
    selected: Boolean,
    selecting: Boolean,
    favorite: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    modifier: Modifier = Modifier,
    corner: Dp = 10.dp,
    aspect: Float = 16f / 9f,
    label: String? = null,
) {
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scale by animateFloatAsState(if (selected) 0.9f else 1f, label = "sel")
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio(aspect)
            .scale(scale)
            .clip(RoundedCornerShape(corner))
            .background(Majin.SurfaceHi)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
    ) {
        AsyncImage(
            model = ImageRequest.Builder(context).data(repo.thumbModel(shot.id)).memoryCacheKey("thumb:${shot.id}").build(),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        if (label != null) {
            Box(
                Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.75f))))
                    .padding(start = 7.dp, end = 7.dp, top = 14.dp, bottom = 5.dp),
            ) { Text(label, color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        Row(Modifier.align(Alignment.TopEnd).padding(5.dp), verticalAlignment = Alignment.CenterVertically) {
            if (favorite) {
                Icon(Icons.Filled.Star, null, tint = Majin.Gold, modifier = Modifier.size(15.dp))
                if (shot.hdr) Spacer(Modifier.width(4.dp))
            }
            if (shot.hdr) HdrBadge()
        }
        if (selecting) {
            Box(Modifier.fillMaxSize().background(if (selected) Majin.Pink.copy(alpha = 0.25f) else Color.Transparent))
            Box(
                Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                    .size(22.dp)
                    .clip(CircleShape)
                    .background(if (selected) Color.White else Color.Black.copy(alpha = 0.35f))
                    .border(2.dp, Color.White, CircleShape),
            ) {
                AnimatedVisibility(selected, enter = scaleIn() + fadeIn(), exit = scaleOut() + fadeOut()) {
                    Icon(Icons.Filled.CheckCircle, null, tint = Majin.Pink, modifier = Modifier.size(22.dp))
                }
            }
        }
    }
}
