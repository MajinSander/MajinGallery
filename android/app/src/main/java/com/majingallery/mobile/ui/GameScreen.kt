package com.majingallery.mobile.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.DownloadForOffline
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.majingallery.mobile.data.Conn

@Composable
fun GameScreen(appId: String) {
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val state by repo.state.collectAsState()
    val lib = state.library
    val game = lib?.games?.firstOrNull { it.appId == appId }
    val shots = remember(lib, appId) { lib?.items?.filter { it.appId == appId }.orEmpty() }
    val selection = remember { Selection() }
    val grid = rememberLazyGridState()
    val density = LocalDensity.current
    val heroModel = repo.coverModel(game?.hero) ?: shots.firstOrNull()?.let { repo.thumbModel(it.id) }
    val accentRaw = rememberAccent(repo.coverModel(game?.cover) ?: heroModel)
    val accent by animateColorAsState(lerp(accentRaw, Color.White, 0.15f), tween(600), label = "accent")
    val saved = remember(state.filesRev, shots) { shots.count { repo.hasFull(it.id) } }

    // Cuánto se ha desplazado la cabecera, para el efecto de profundidad y la barra superior.
    val scrolled by remember { derivedStateOf { if (grid.firstVisibleItemIndex > 0) 10_000f else grid.firstVisibleItemScrollOffset.toFloat() } }
    val heroPx = with(density) { 300.dp.toPx() }

    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to accentRaw.copy(alpha = 0.10f), 0.5f to Majin.Bg))) {
        LazyVerticalGrid(
            state = grid,
            columns = GridCells.Adaptive(150.dp),
            contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 40.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Box(Modifier.bleed(12.dp).height(300.dp)) {
                    AsyncImage(
                        model = heroModel,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize().graphicsLayer {
                            val y = scrolled.coerceAtMost(heroPx)
                            translationY = y * 0.5f
                            val s = 1f + y / heroPx * 0.08f
                            scaleX = s; scaleY = s
                            alpha = 1f - (y / heroPx) * 0.6f
                        },
                    )
                    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.35f), 0.4f to Color.Transparent, 1f to Majin.Bg)))
                    Column(Modifier.align(Alignment.BottomStart).padding(horizontal = 20.dp, vertical = 8.dp)) {
                        if (game?.logo != null) {
                            AsyncImage(
                                model = repo.coverModel(game.logo), contentDescription = game.name, contentScale = ContentScale.Fit,
                                alignment = Alignment.BottomStart, modifier = Modifier.height(84.dp).widthIn(max = 300.dp),
                            )
                        } else {
                            Text(game?.name ?: "", style = MaterialTheme.typography.displaySmall, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(Modifier.padding(horizontal = 4.dp)) {
                    Spacer(Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Stat(shots.size.toString(), if (shots.size == 1) "captura" else "capturas", accent)
                        if ((game?.hdr ?: 0) > 0) Stat(game!!.hdr.toString(), "en HDR", Majin.Gold)
                        game?.let { Stat(relative(it.last).cap(), "la última", accent) }
                    }
                    Spacer(Modifier.height(12.dp))
                    val all = saved == shots.size && shots.isNotEmpty()
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(accent.copy(alpha = 0.14f))
                            .clickable(enabled = !all && state.conn == Conn.Online) { repo.keepOffline(appId) }
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(if (all) Icons.Outlined.CloudDone else Icons.Outlined.DownloadForOffline, null, tint = accent, modifier = Modifier.size(24.dp))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(if (all) "Todo guardado en el móvil" else "Guardar el juego sin conexión", fontWeight = FontWeight.SemiBold)
                            Text(
                                if (all) "Lo ves a resolución completa aunque el PC esté apagado"
                                else "$saved de ${shots.size} a resolución completa" + if (state.conn != Conn.Online) " · conecta con el PC" else "",
                                color = Majin.Muted, fontSize = 12.sp,
                            )
                        }
                    }
                    SyncBar(state)
                }
            }
            shotsByDayPadded(this, lib, shots, selection) { i -> nav.go(Route.Viewer(shots.map { it.id }, i)) }
        }

        // Barra superior que aparece al bajar.
        val barAlpha = (scrolled / (heroPx * 0.7f)).coerceIn(0f, 1f)
        Row(
            Modifier
                .fillMaxWidth()
                .background(Majin.Bg.copy(alpha = barAlpha * 0.96f))
                .statusBarsPadding()
                .padding(horizontal = 6.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = { nav.back() }, modifier = Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.35f * (1 - barAlpha)))) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Volver", tint = Color.White)
            }
            Spacer(Modifier.width(8.dp))
            Text(game?.name ?: "", style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.graphicsLayer { alpha = barAlpha })
        }
        if (selection.active) SelectionBar(selection, lib, Modifier.align(Alignment.TopCenter))
    }
}

private fun shotsByDayPadded(
    scope: androidx.compose.foundation.lazy.grid.LazyGridScope,
    lib: com.majingallery.mobile.data.Library?,
    shots: List<com.majingallery.mobile.data.Shot>,
    selection: Selection,
    onOpen: (Int) -> Unit,
) {
    // Mismo agrupado por días, con margen lateral (la cabecera va a sangre).
    scope.item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(2.dp)) }
    scope.shotsByDay(lib, shots, selection, showGame = false, onOpen = onOpen)
}

/** Ocupa también el margen lateral de la rejilla (para la imagen de cabecera a sangre). */
private fun Modifier.bleed(side: androidx.compose.ui.unit.Dp) = this.layout { m, c ->
    val extra = (side * 2).roundToPx()
    val w = c.maxWidth + extra
    val p = m.measure(c.copy(minWidth = w, maxWidth = w))
    layout(c.maxWidth, p.height) { p.place(-extra / 2, 0) }
}

@Composable
private fun Stat(value: String, label: String, color: Color) {
    Column(
        Modifier.clip(RoundedCornerShape(14.dp)).background(Majin.SurfaceHi).padding(horizontal = 14.dp, vertical = 9.dp),
    ) {
        Text(value, color = color, fontWeight = FontWeight.ExtraBold, fontSize = 17.sp, maxLines = 1)
        Text(label, color = Majin.Muted, fontSize = 11.sp)
    }
}
