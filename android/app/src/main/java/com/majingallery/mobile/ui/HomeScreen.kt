package com.majingallery.mobile.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Collections
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.SportsEsports
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Collections
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.SportsEsports
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.majingallery.mobile.R
import com.majingallery.mobile.data.AppState
import com.majingallery.mobile.data.Conn
import com.majingallery.mobile.data.Game
import com.majingallery.mobile.data.Library
import com.majingallery.mobile.data.Shot
import kotlinx.coroutines.delay
import kotlin.math.absoluteValue

private enum class Tab(val label: String, val on: ImageVector, val off: ImageVector) {
    Games("Juegos", Icons.Filled.SportsEsports, Icons.Outlined.SportsEsports),
    Recent("Recientes", Icons.Filled.Schedule, Icons.Outlined.Schedule),
    Saved("Favoritos", Icons.Filled.Star, Icons.Outlined.StarOutline),
}

@Composable
fun HomeScreen() {
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val state by repo.state.collectAsState()
    var tab by rememberSaveable { mutableStateOfTab() }
    val selection = remember { Selection() }
    val lib = state.library

    Box(Modifier.fillMaxSize()) {
        Crossfade(tab, label = "tab") { t ->
            when (t) {
                Tab.Games -> GamesTab(state)
                Tab.Recent -> ShotFeed(lib, lib?.items.orEmpty(), selection, header = { TopHeader(state, "Recientes", inset = 8.dp) }, showGame = true)
                Tab.Saved -> SavedTab(state, selection)
            }
        }
        if (selection.active) SelectionBar(selection, lib, Modifier.align(Alignment.TopCenter))
        BottomBar(tab, Modifier.align(Alignment.BottomCenter)) {
            if (tab == it) return@BottomBar
            selection.clear()
            tab = it
        }
    }
}

private fun mutableStateOfTab() = androidx.compose.runtime.mutableStateOf(Tab.Games)

/** Cabecera: logo, título, estado del PC y ajustes. */
@Composable
fun TopHeader(state: AppState, title: String, inset: androidx.compose.ui.unit.Dp = 20.dp) {
    val nav = LocalNav.current
    Column(Modifier.fillMaxWidth().statusBarsPadding().padding(start = inset, end = 0.dp, top = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.headlineMedium)
                Spacer(Modifier.height(2.dp))
                ConnChip(state)
            }
            IconButton(onClick = { nav.go(Route.Settings) }) { Icon(Icons.Outlined.Settings, "Ajustes", tint = Majin.Muted) }
        }
        SyncBar(state)
    }
}

@Composable
fun ConnChip(state: AppState) {
    val repo = LocalRepo.current
    val (color, text) = when (state.conn) {
        Conn.Online -> Majin.Ok to "Conectado a ${state.pc?.name ?: "tu PC"}"
        Conn.Searching, Conn.Starting -> Majin.Gold to "Buscando tu PC…"
        Conn.Offline -> Majin.Faint to "Sin conexión · galería guardada"
        Conn.Unpaired -> Color(0xFFFF6B6B) to "Vuelve a vincular el móvil"
        Conn.NoPc -> Majin.Faint to "Sin PC vinculado"
    }
    val pulse = rememberInfiniteTransition(label = "pulse")
    val a by pulse.animateFloat(0.35f, 1f, infiniteRepeatable(tween(900, easing = LinearEasing), RepeatMode.Reverse), label = "a")
    val nav = LocalNav.current
    Row(
        Modifier.clip(RoundedCornerShape(50)).clickable {
            if (state.conn == Conn.Unpaired || state.conn == Conn.NoPc) nav.go(Route.Connect) else repo.refresh()
        }.padding(vertical = 2.dp, horizontal = 0.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).graphicsLayer { alpha = if (state.conn == Conn.Searching || state.conn == Conn.Starting) a else 1f }.clip(CircleShape).background(color))
        Spacer(Modifier.width(7.dp))
        Text(text, color = Majin.Muted, fontSize = 13.sp)
    }
}

@Composable
fun SyncBar(state: AppState) {
    AnimatedVisibility(state.sync != null, enter = expandVertically(), exit = shrinkVertically()) {
        val s = state.sync
        Column(Modifier.padding(end = 12.dp, top = 10.dp)) {
            Text(
                s?.let { if (it.total > 0) "${it.label} · ${it.done}/${it.total}" else it.label } ?: "",
                color = Majin.Muted, fontSize = 12.sp,
            )
            Spacer(Modifier.height(5.dp))
            if (s != null && s.total > 0) {
                LinearProgressIndicator(progress = { s.done / s.total.toFloat() }, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(50)), color = Majin.Pink, trackColor = Majin.SurfaceHi)
            } else {
                LinearProgressIndicator(Modifier.fillMaxWidth().clip(RoundedCornerShape(50)), color = Majin.Pink, trackColor = Majin.SurfaceHi)
            }
        }
    }
}

@Composable
private fun BottomBar(tab: Tab, modifier: Modifier, onTab: (Tab) -> Unit) {
    Box(
        modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, Majin.Bg.copy(alpha = 0.92f), Majin.Bg)))
            .navigationBarsPadding()
            .padding(top = 18.dp, bottom = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .shadow(18.dp, RoundedCornerShape(50), ambientColor = Majin.Pink, spotColor = Majin.Pink)
                .clip(RoundedCornerShape(50))
                .background(Majin.SurfaceHi)
                .padding(5.dp),
        ) {
            Tab.entries.forEach { t ->
                val on = t == tab
                Row(
                    Modifier
                        .clip(RoundedCornerShape(50))
                        .background(if (on) Majin.Glow else Brush.linearGradient(listOf(Color.Transparent, Color.Transparent)))
                        .clickable { onTab(t) }
                        .padding(horizontal = if (on) 18.dp else 16.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (on) t.on else t.off, t.label, tint = if (on) Color.White else Majin.Muted, modifier = Modifier.size(21.dp))
                    AnimatedVisibility(on) {
                        Text(t.label, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
    }
}

// --- Juegos ----------------------------------------------------------------------------

@Composable
private fun GamesTab(state: AppState) {
    val lib = state.library
    val nav = LocalNav.current
    LazyVerticalGrid(
        columns = GridCells.Adaptive(108.dp),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 120.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) { TopHeader(state, "MajinGallery", inset = 4.dp) }
        if (lib == null || lib.games.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { EmptyState(state) }
            return@LazyVerticalGrid
        }
        item(span = { GridItemSpan(maxLineSpan) }) { Featured(lib.games.take(6), lib) }
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.Bottom) {
                Text("Biblioteca", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                Text("${plural(lib.games.size, "juego", "juegos")} · ${plural(lib.items.size, "captura", "capturas")}", color = Majin.Muted, fontSize = 13.sp)
            }
        }
        items(lib.games, key = { it.appId }) { g -> CoverTile(g) { nav.go(Route.Game(g.appId)) } }
    }
}

/** Carrusel con el arte grande (hero) y el logo de los juegos con capturas más recientes. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Featured(games: List<Game>, lib: Library) {
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val pager = rememberPagerState { games.size }
    LaunchedEffect(pager, games.size) {
        while (games.size > 1) {
            delay(5500)
            if (!pager.isScrollInProgress) pager.animateScrollToPage((pager.currentPage + 1) % games.size, animationSpec = tween(700))
        }
    }
    Column(Modifier.padding(top = 14.dp)) {
        HorizontalPager(pager, pageSpacing = 12.dp, modifier = Modifier.fillMaxWidth()) { page ->
            val g = games[page]
            val offset = (pager.currentPage - page + pager.currentPageOffsetFraction)
            val latest = remember(lib, g.appId) { lib.items.firstOrNull { it.appId == g.appId } }
            Box(
                Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 9.5f)
                    .graphicsLayer {
                        val s = 1f - 0.06f * offset.absoluteValue.coerceAtMost(1f)
                        scaleX = s; scaleY = s
                    }
                    .shadow(16.dp, RoundedCornerShape(22.dp))
                    .clip(RoundedCornerShape(22.dp))
                    .background(Majin.SurfaceHi)
                    .clickable { nav.go(Route.Game(g.appId)) },
            ) {
                // Arte del juego; si no hay, su captura más reciente.
                AsyncImage(
                    model = repo.coverModel(g.hero) ?: latest?.let { repo.thumbModel(it.id) },
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize().graphicsLayer { translationX = offset * size.width * 0.25f },
                )
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.35f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.85f))))
                Column(Modifier.align(Alignment.BottomStart).padding(16.dp)) {
                    if (g.logo != null) {
                        AsyncImage(
                            model = repo.coverModel(g.logo),
                            contentDescription = g.name,
                            contentScale = ContentScale.Fit,
                            alignment = Alignment.BottomStart,
                            modifier = Modifier.height(58.dp).widthIn(max = 230.dp),
                        )
                    } else {
                        Text(g.name, style = MaterialTheme.typography.headlineSmall, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Pill(plural(g.count, "captura", "capturas"), color = Color.White.copy(alpha = 0.18f))
                        if (g.hdr > 0) {
                            Spacer(Modifier.width(6.dp))
                            HdrBadge()
                        }
                        Spacer(Modifier.width(8.dp))
                        Text(relative(g.last).cap(), color = Color.White.copy(alpha = 0.75f), fontSize = 12.sp)
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.align(Alignment.CenterHorizontally)) {
            repeat(games.size) { i ->
                val on = i == pager.currentPage
                Box(
                    Modifier.padding(horizontal = 3.dp).height(6.dp).width(if (on) 20.dp else 6.dp).clip(CircleShape)
                        .background(if (on) Majin.Pink else Majin.Faint.copy(alpha = 0.5f)),
                )
            }
        }
    }
}

@Composable
private fun CoverTile(g: Game, onClick: () -> Unit) {
    val repo = LocalRepo.current
    Column(Modifier.clickable(onClick = onClick)) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .shadow(10.dp, RoundedCornerShape(14.dp))
                .clip(RoundedCornerShape(14.dp))
                .background(Brush.linearGradient(listOf(Majin.SurfaceHi, Majin.PinkDeep.copy(alpha = 0.45f)))),
        ) {
            val model = repo.coverModel(g.cover)
            if (model != null) {
                AsyncImage(model = model, contentDescription = g.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            } else {
                // Sin portada vertical: la cabecera horizontal centrada, o el nombre.
                if (g.header != null) {
                    AsyncImage(model = repo.coverModel(g.header), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize().graphicsLayer { alpha = 0.35f })
                }
                Text(
                    g.name, color = Color.White, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, fontSize = 14.sp,
                    modifier = Modifier.align(Alignment.Center).padding(10.dp), maxLines = 4, overflow = TextOverflow.Ellipsis,
                )
            }
            Pill(g.count.toString(), Modifier.align(Alignment.BottomEnd).padding(6.dp))
        }
        Spacer(Modifier.height(6.dp))
        Text(g.name, fontSize = 12.sp, color = Majin.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun EmptyState(state: AppState) {
    val nav = LocalNav.current
    Column(Modifier.fillMaxWidth().padding(top = 80.dp, start = 24.dp, end = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Image(painterResource(R.drawable.logo), null, Modifier.size(120.dp))
        Spacer(Modifier.height(18.dp))
        Text(
            when (state.conn) {
                Conn.Online -> "Todavía no hay capturas en el PC"
                Conn.Searching, Conn.Starting -> "Conectando con tu PC…"
                else -> "Abre MajinGallery en el PC"
            },
            style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(6.dp))
        Text("Con el programa abierto y el móvil en el mismo Wi-Fi, tus capturas aparecen aquí y se guardan para verlas sin conexión.", color = Majin.Muted, textAlign = TextAlign.Center)
        if (state.conn == Conn.Unpaired || state.conn == Conn.NoPc) {
            Spacer(Modifier.height(18.dp))
            GlowButton("Vincular con el PC") { nav.go(Route.Connect) }
        }
    }
}

@Composable
fun GlowButton(text: String, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        modifier
            .shadow(if (enabled) 14.dp else 0.dp, RoundedCornerShape(50), ambientColor = Majin.Pink, spotColor = Majin.Pink)
            .clip(RoundedCornerShape(50))
            .background(if (enabled) Majin.Glow else Brush.linearGradient(listOf(Majin.SurfaceHi, Majin.SurfaceHi)))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 26.dp, vertical = 14.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = if (enabled) Color.White else Majin.Faint, fontWeight = FontWeight.Bold) }
}

// --- Rejilla de capturas por día ---------------------------------------------------------

/** Capturas agrupadas por día con cabeceras. Lo usan Recientes, Favoritos, juegos y álbumes. */
fun LazyGridScope.shotsByDay(
    lib: Library?,
    shots: List<Shot>,
    selection: Selection,
    showGame: Boolean,
    sidePadding: androidx.compose.ui.unit.Dp = 0.dp,
    onOpen: (Int) -> Unit,
) {
    val favs = lib?.favorites?.toHashSet() ?: emptySet()
    val perDay = shots.groupingBy { dayKey(it.date) }.eachCount()
    val names = lib?.games?.associate { it.appId to it.name }.orEmpty()
    var lastDay = -1
    shots.forEachIndexed { index, s ->
        val d = dayKey(s.date)
        if (d != lastDay) {
            lastDay = d
            val count = perDay[d] ?: 0
            item(key = "day-$d-$index", span = { GridItemSpan(maxLineSpan) }) {
                Row(Modifier.padding(start = sidePadding + 2.dp, end = sidePadding + 2.dp, top = 14.dp, bottom = 2.dp), verticalAlignment = Alignment.Bottom) {
                    Text(dayLabel(s.date), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    Text(count.toString(), color = Majin.Faint, fontSize = 12.sp)
                }
            }
        }
        item(key = s.id) {
            ShotTile(
                shot = s,
                selected = s.id in selection.ids,
                selecting = selection.active,
                favorite = s.id in favs,
                label = if (showGame) names[s.appId] else null,
                onClick = { if (selection.active) selection.toggle(s.id) else onOpen(index) },
                onLongClick = { selection.toggle(s.id) },
            )
        }
    }
}

@Composable
fun ShotFeed(lib: Library?, shots: List<Shot>, selection: Selection, header: @Composable () -> Unit, showGame: Boolean, empty: String = "Nada por aquí todavía") {
    val nav = LocalNav.current
    LazyVerticalGrid(
        columns = GridCells.Adaptive(110.dp),
        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 120.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) { header() }
        if (shots.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Text(empty, color = Majin.Muted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 60.dp))
            }
        }
        shotsByDay(lib, shots, selection, showGame) { i -> nav.go(Route.Viewer(shots.map { it.id }, i)) }
    }
}

// --- Favoritos y álbumes ----------------------------------------------------------------

@Composable
private fun SavedTab(state: AppState, selection: Selection) {
    val lib = state.library
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val favs = remember(lib) { lib?.let { l -> val f = l.favorites.toHashSet(); l.items.filter { it.id in f } }.orEmpty() }
    ShotFeed(lib, favs, selection, showGame = true, empty = "Marca capturas con la estrella para tenerlas aquí", header = {
        Column {
            TopHeader(state, "Favoritos", inset = 8.dp)
            val albums = lib?.albums.orEmpty()
            if (albums.isNotEmpty()) {
                Text("Álbumes", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 8.dp, top = 16.dp, bottom = 8.dp))
                LazyRow(contentPadding = PaddingValues(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(albums, key = { it.id }) { a ->
                        Box(
                            Modifier.width(170.dp).aspectRatio(16f / 10f).clip(RoundedCornerShape(16.dp)).background(Majin.SurfaceHi)
                                .clickable { nav.go(Route.Album(a.id)) },
                        ) {
                            a.items.firstOrNull()?.let { AsyncImage(model = repo.thumbModel(it), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
                            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.3f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.8f))))
                            Column(Modifier.align(Alignment.BottomStart).padding(10.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Outlined.Collections, null, tint = Majin.Pink, modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(5.dp))
                                    Text(a.name, color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                                Text(plural(a.items.size, "captura", "capturas"), color = Color.White.copy(alpha = 0.7f), fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
        }
    })
}

@Composable
fun AlbumScreen(id: String) {
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val state by repo.state.collectAsState()
    val lib = state.library
    val album = lib?.albums?.firstOrNull { it.id == id }
    val selection = remember { Selection() }
    val shots = remember(lib, id) { album?.let { a -> val byId = lib.items.associateBy { it.id }; a.items.mapNotNull { byId[it] } }.orEmpty() }
    Box(Modifier.fillMaxSize()) {
        ShotFeed(lib, shots, selection, showGame = true, header = {
            Row(Modifier.statusBarsPadding().padding(start = 4.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { nav.back() }) { Icon(Icons.Outlined.Close, "Volver") }
                Column {
                    Text(album?.name ?: "Álbum", style = MaterialTheme.typography.headlineSmall)
                    Text(plural(shots.size, "captura", "capturas"), color = Majin.Muted, fontSize = 13.sp)
                }
            }
        })
        if (selection.active) SelectionBar(selection, lib, Modifier.align(Alignment.TopCenter))
    }
}

/** Barra de selección múltiple: compartir, guardar o salir. */
@Composable
fun SelectionBar(selection: Selection, lib: Library?, modifier: Modifier = Modifier) {
    val actions = LocalActions.current
    val shots = { lib?.items?.filter { it.id in selection.ids }.orEmpty() }
    Row(
        modifier
            .fillMaxWidth()
            .background(Majin.SurfaceHi)
            .statusBarsPadding()
            .padding(horizontal = 6.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = { selection.clear() }) { Icon(Icons.Outlined.Close, "Cancelar") }
        Text("${selection.ids.size} seleccionadas", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        IconButton(onClick = { actions.request(Action.Save, shots()); selection.clear() }) { Icon(Icons.Outlined.Download, "Guardar en el móvil") }
        IconButton(onClick = { actions.request(Action.Share, shots()); selection.clear() }) { Icon(Icons.Outlined.Share, "Compartir", tint = Majin.Pink) }
    }
}
