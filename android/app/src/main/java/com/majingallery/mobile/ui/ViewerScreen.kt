package com.majingallery.mobile.ui

import android.app.Activity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.majingallery.mobile.data.Conn
import com.majingallery.mobile.data.Shot
import kotlinx.coroutines.launch

@Composable
fun ViewerScreen(ids: List<String>, start: Int) {
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val actions = LocalActions.current
    val state by repo.state.collectAsState()
    val lib = state.library
    val shots = remember(lib, ids) { val byId = lib?.items?.associateBy { it.id }.orEmpty(); ids.mapNotNull { byId[it] } }
    if (shots.isEmpty()) {
        LaunchedEffect(Unit) { nav.back() }
        return
    }
    val pager = rememberPagerState(initialPage = start.coerceIn(0, shots.lastIndex)) { shots.size }
    var chrome by remember { mutableStateOf(true) }
    var zoomed by remember { mutableStateOf(false) }
    var info by remember { mutableStateOf<Shot?>(null) }
    val scope = rememberCoroutineScope()
    val current = shots[pager.currentPage.coerceIn(0, shots.lastIndex)]
    val favs = lib?.favorites?.toHashSet().orEmpty()

    // Pantalla completa de verdad: sin barras del sistema mientras se ocultan los controles.
    val view = LocalView.current
    DisposableEffect(chrome) {
        val window = (view.context as? Activity)?.window
        val ctl = window?.let { WindowCompat.getInsetsController(it, view) }
        ctl?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (chrome) ctl?.show(WindowInsetsCompat.Type.systemBars()) else ctl?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose { ctl?.show(WindowInsetsCompat.Type.systemBars()) }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(pager, beyondViewportPageCount = 1, userScrollEnabled = !zoomed, pageSpacing = 16.dp, modifier = Modifier.fillMaxSize()) { page ->
            val shot = shots[page]
            ZoomableShot(shot, active = page == pager.currentPage, onTap = { chrome = !chrome }, onZoom = { if (page == pager.currentPage) zoomed = it })
        }

        AnimatedVisibility(chrome, enter = fadeIn() + slideInVertically { -it / 2 }, exit = fadeOut() + slideOutVertically { -it / 2 }, modifier = Modifier.align(Alignment.TopCenter)) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.75f), Color.Transparent)))
                    .statusBarsPadding()
                    .padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 28.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Volver", tint = Color.White) }
                Column(Modifier.weight(1f)) {
                    Text(repo.gameName(current.appId), color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(longDate(current.date), color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp)
                }
                if (current.hdr) HdrBadge(Modifier.padding(end = 8.dp))
                Text("${pager.currentPage + 1}/${shots.size}", color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp, modifier = Modifier.padding(end = 12.dp))
            }
        }

        AnimatedVisibility(chrome, enter = fadeIn() + slideInVertically { it / 2 }, exit = fadeOut() + slideOutVertically { it / 2 }, modifier = Modifier.align(Alignment.BottomCenter)) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.85f))))
                    .navigationBarsPadding()
                    .padding(top = 30.dp, bottom = 8.dp),
            ) {
                lib?.notes?.get(current.id)?.let { note ->
                    Text("“$note”", color = Color.White.copy(alpha = 0.9f), fontSize = 13.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp))
                }
                Filmstrip(shots, pager.currentPage) { scope.launch { pager.animateScrollToPage(it) } }
                Spacer(Modifier.height(10.dp))
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                    val fav = current.id in favs
                    ViewerAction(if (fav) Icons.Filled.Star else Icons.Outlined.StarOutline, if (fav) "Favorita" else "Favorito", if (fav) Majin.Gold else Color.White, enabled = state.conn == Conn.Online) {
                        scope.launch { runCatching { repo.toggleFavorite(current.id) }.onFailure { repo.say(it.message ?: "Sin conexión") } }
                    }
                    ViewerAction(Icons.Outlined.Download, "Guardar", Color.White) { actions.request(Action.Save, listOf(current)) }
                    ViewerAction(Icons.Outlined.Share, "Compartir", Majin.Pink) { actions.request(Action.Share, listOf(current)) }
                    ViewerAction(Icons.Outlined.Info, "Info", Color.White) { info = current }
                }
            }
        }
    }

    info?.let { InfoSheet(it) { info = null } }
}

@Composable
private fun ViewerAction(icon: ImageVector, label: String, tint: Color, enabled: Boolean = true, onClick: () -> Unit) {
    Column(
        Modifier.clip(RoundedCornerShape(14.dp)).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 14.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, label, tint = if (enabled) tint else tint.copy(alpha = 0.35f), modifier = Modifier.size(25.dp))
        Spacer(Modifier.height(3.dp))
        Text(label, color = Color.White.copy(alpha = if (enabled) 0.85f else 0.35f), fontSize = 11.sp)
    }
}

@Composable
private fun Filmstrip(shots: List<Shot>, current: Int, onPick: (Int) -> Unit) {
    val repo = LocalRepo.current
    val list = rememberLazyListState(initialFirstVisibleItemIndex = (current - 3).coerceAtLeast(0))
    LaunchedEffect(current) { list.animateScrollToItem((current - 3).coerceAtLeast(0)) }
    LazyRow(state = list, horizontalArrangement = Arrangement.spacedBy(4.dp), contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp)) {
        itemsIndexed(shots, key = { _, s -> s.id }) { i, s ->
            val on = i == current
            val w by animateFloatAsState(if (on) 64f else 40f, label = "w")
            AsyncImage(
                model = repo.thumbModel(s.id), contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier
                    .width(w.dp).height(40.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .graphicsLayer { alpha = if (on) 1f else 0.55f }
                    .clickable { onPick(i) },
            )
        }
    }
}

/** Imagen con zoom: pellizcar, doble toque y arrastrar. Con zoom 1 deja pasar el deslizamiento al carrusel. */
@Composable
private fun ZoomableShot(shot: Shot, active: Boolean, onTap: () -> Unit, onZoom: (Boolean) -> Unit) {
    val repo = LocalRepo.current
    val context = LocalContext.current
    val state by repo.state.collectAsState()
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var box by remember { mutableStateOf(IntSize.Zero) }
    var loading by remember { mutableStateOf(false) }
    val animScale by animateFloatAsState(scale, label = "zoom")

    // Lo que se ve a pantalla completa se guarda en el móvil, así está también sin conexión.
    val hasFull = remember(state.filesRev, shot.id) { repo.hasFull(shot.id) }
    LaunchedEffect(shot.id, active, state.conn) {
        if (active && !hasFull && state.conn == Conn.Online) {
            loading = true
            runCatching { repo.ensure(shot, com.majingallery.mobile.data.Variant.JPG) }
            loading = false
        }
    }
    LaunchedEffect(active) {
        if (!active) { scale = 1f; offset = Offset.Zero }
    }

    fun clamp(o: Offset, s: Float): Offset {
        val maxX = (box.width * (s - 1)) / 2f
        val maxY = (box.height * (s - 1)) / 2f
        return Offset(o.x.coerceIn(-maxX, maxX), o.y.coerceIn(-maxY, maxY))
    }

    Box(
        Modifier
            .fillMaxSize()
            .onSizeChanged { box = it }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val event = awaitPointerEvent()
                        val pointers = event.changes.count { it.pressed }
                        if (pointers > 1 || scale > 1.01f) {
                            val zoom = event.calculateZoom()
                            val pan = event.calculatePan()
                            val centroid = event.calculateCentroid(useCurrent = true)
                            val newScale = (scale * zoom).coerceIn(1f, 6f)
                            // Zoom hacia los dedos, no hacia el centro.
                            val c = centroid - Offset(box.width / 2f, box.height / 2f)
                            val newOffset = (offset + c) * (newScale / scale) - c + pan
                            scale = newScale
                            offset = clamp(newOffset, newScale)
                            onZoom(scale > 1.01f)
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (event.changes.any { it.pressed })
                    if (scale < 1.02f) { scale = 1f; offset = Offset.Zero; onZoom(false) }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(
                    onTap = { onTap() },
                    onDoubleTap = { p ->
                        if (scale > 1.01f) { scale = 1f; offset = Offset.Zero; onZoom(false) }
                        else {
                            val s = 2.6f
                            val c = p - Offset(box.width / 2f, box.height / 2f)
                            scale = s
                            offset = clamp(-c * (s - 1), s)
                            onZoom(true)
                        }
                    },
                )
            },
        contentAlignment = Alignment.Center,
    ) {
        AsyncImage(
            model = ImageRequest.Builder(context)
                .data(if (hasFull) repo.fullFile(shot.id) else repo.thumbModel(shot.id))
                .memoryCacheKey(if (hasFull) "full:${shot.id}" else "thumb:${shot.id}")
                .placeholderMemoryCacheKey("thumb:${shot.id}")
                .build(),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize().graphicsLayer {
                scaleX = animScale; scaleY = animScale
                translationX = offset.x; translationY = offset.y
            },
        )
        if (loading) {
            CircularProgressIndicator(color = Color.White.copy(alpha = 0.8f), strokeWidth = 2.dp, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 64.dp, end = 18.dp).size(18.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun InfoSheet(shot: Shot, onDismiss: () -> Unit) {
    val repo = LocalRepo.current
    val lib = repo.state.collectAsState().value.library
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Majin.Surface) {
        Column(Modifier.padding(horizontal = 22.dp).padding(bottom = 24.dp).navigationBarsPadding()) {
            Text(repo.gameName(shot.appId), style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(14.dp))
            InfoRow("Fecha", longDate(shot.date))
            if (shot.width != null && shot.height != null) InfoRow("Resolución", "${shot.width} × ${shot.height}")
            InfoRow("JPG de Steam", bytes(shot.size))
            shot.orig?.let { InfoRow(if (shot.hdr) "Original HDR" else "Original", "${it.ext.removePrefix(".").uppercase()} · ${bytes(it.size)}") }
            InfoRow("En el móvil", if (repo.hasFull(shot.id)) "Guardada a resolución completa" else "Solo miniatura")
            shot.caption?.let { InfoRow("Descripción", it) }
            lib?.notes?.get(shot.id)?.let { InfoRow("Nota", it) }
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 7.dp)) {
        Text(label, color = Majin.Muted, modifier = Modifier.width(120.dp))
        Text(value, modifier = Modifier.weight(1f))
    }
}
