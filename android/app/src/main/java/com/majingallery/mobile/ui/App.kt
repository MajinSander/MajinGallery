package com.majingallery.mobile.ui

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.HdrOn
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.majingallery.mobile.data.Conn
import com.majingallery.mobile.data.Repository
import com.majingallery.mobile.data.Shot
import com.majingallery.mobile.data.Variant
import kotlinx.coroutines.launch

sealed interface Route {
    data object Home : Route
    data class Game(val appId: String) : Route
    data class Album(val id: String) : Route
    data class Viewer(val ids: List<String>, val index: Int) : Route
    data object Settings : Route
    data object Connect : Route
}

class Nav(private val stack: SnapshotStateList<Route>) {
    val current: Route get() = stack.last()
    val depth: Int get() = stack.size
    fun go(r: Route) { stack.add(r) }
    fun back(): Boolean = if (stack.size > 1) { stack.removeAt(stack.lastIndex); true } else false
    fun home() { while (stack.size > 1) stack.removeAt(stack.lastIndex) }
}

val LocalNav = staticCompositionLocalOf<Nav> { error("Sin navegación") }

/** Selección múltiple compartida por las rejillas. */
class Selection {
    val ids = mutableStateListOf<String>()
    val active get() = ids.isNotEmpty()
    fun toggle(id: String) { if (id in ids) ids.remove(id) else ids.add(id) }
    fun clear() = ids.clear()
}

enum class Action { Share, Save }

/** Compartir y guardar: si hay varias versiones (HDR), pregunta cuál con una hoja inferior. */
class ShotActions(val request: (Action, List<Shot>) -> Unit)

val LocalActions = staticCompositionLocalOf<ShotActions> { error("Sin acciones") }

@Composable
fun App(repo: Repository) {
    val state by repo.state.collectAsState()
    val stack = remember { mutableStateListOf<Route>(Route.Home) }
    val nav = remember { Nav(stack) }
    val needsConnect = state.library == null && state.conn == Conn.NoPc

    var pending by remember { mutableStateOf<Pair<Action, List<Shot>>?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    fun run(action: Action, shots: List<Shot>, v: Variant) {
        busy = if (action == Action.Share) "Preparando…" else "Guardando…"
        scope.launch {
            try {
                if (action == Action.Share) context.startActivity(repo.shareIntent(shots, v))
                else {
                    val n = repo.export(shots, v)
                    Toast.makeText(context, if (n == 1) "Guardada en Imágenes/MajinGallery" else "$n capturas guardadas en Imágenes/MajinGallery", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                Toast.makeText(context, e.message ?: "No se ha podido", Toast.LENGTH_LONG).show()
            } finally {
                busy = null
            }
        }
    }

    val actions = remember {
        ShotActions { action, shots ->
            if (shots.isEmpty()) return@ShotActions
            if (shots.any { it.orig != null }) pending = action to shots else run(action, shots, Variant.JPG)
        }
    }

    LaunchedEffect(state.message) {
        state.message?.let {
            Toast.makeText(context, it, Toast.LENGTH_SHORT).show()
            repo.consumeMessage()
        }
    }

    CompositionLocalProvider(LocalRepo provides repo, LocalNav provides nav, LocalActions provides actions, LocalContentColor provides Majin.Text) {
        Box(Modifier.fillMaxSize().background(Majin.Bg)) {
            if (needsConnect) {
                ConnectScreen(onDone = { nav.home() })
            } else {
                BackHandler(enabled = nav.depth > 1) { nav.back() }
                AnimatedContent(
                    targetState = stack.toList(),
                    transitionSpec = {
                        val forward = targetState.size >= initialState.size
                        val toViewer = targetState.last() is Route.Viewer || initialState.last() is Route.Viewer
                        if (toViewer) {
                            (fadeIn(tween(220)) + scaleIn(tween(260), initialScale = 0.94f)) togetherWith (fadeOut(tween(200)))
                        } else if (forward) {
                            (slideInHorizontally(tween(320)) { it / 3 } + fadeIn(tween(260))) togetherWith (slideOutHorizontally(tween(320)) { -it / 6 } + fadeOut(tween(200)))
                        } else {
                            (slideInHorizontally(tween(320)) { -it / 6 } + fadeIn(tween(260))) togetherWith (slideOutHorizontally(tween(320)) { it / 3 } + fadeOut(tween(200)))
                        }
                    },
                    contentKey = { it.size.toString() + it.last().toString() },
                    label = "nav",
                ) { s ->
                    when (val r = s.last()) {
                        Route.Home -> HomeScreen()
                        is Route.Game -> GameScreen(r.appId)
                        is Route.Album -> AlbumScreen(r.id)
                        is Route.Viewer -> ViewerScreen(r.ids, r.index)
                        Route.Settings -> SettingsScreen()
                        Route.Connect -> ConnectScreen(onDone = { nav.home() })
                    }
                }
            }

            busy?.let {
                Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f)).clickable(enabled = true) {}, contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        CircularProgressIndicator(color = Majin.Pink)
                        Spacer(Modifier.height(14.dp))
                        Text(it, color = Color.White, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        BackHandler(enabled = pending != null) { pending = null }
        pending?.let { (action, shots) -> VariantSheet(action, shots, onDismiss = { pending = null }) { v -> pending = null; run(action, shots, v) } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun VariantSheet(action: Action, shots: List<Shot>, onDismiss: () -> Unit, onPick: (Variant) -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val repo = LocalRepo.current
    val online = repo.state.collectAsState().value.conn == Conn.Online
    val anyHdr = shots.any { it.hdr }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = Majin.Surface) {
        Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 18.dp).navigationBarsPadding()) {
            Text(
                (if (action == Action.Share) "Compartir" else "Guardar en el móvil") + if (shots.size > 1) " · ${shots.size} capturas" else "",
                style = androidx.compose.material3.MaterialTheme.typography.titleLarge,
            )
            Spacer(Modifier.height(4.dp))
            Text("¿Qué versión?", color = Majin.Muted)
            Spacer(Modifier.height(14.dp))
            val options = buildList {
                add(Variant.JPG)
                if (anyHdr) add(Variant.SDR)
                add(Variant.ORIGINAL)
            }
            for (v in options) {
                // Sin conexión solo vale lo que ya está descargado.
                val available = online || shots.all { repo.fullFile(it.id, v, it.orig?.ext ?: ".jpg").exists() }
                VariantRow(
                    icon = when (v) { Variant.JPG -> Icons.Outlined.Image; Variant.SDR -> Icons.Outlined.AutoAwesome; Variant.ORIGINAL -> Icons.Outlined.HdrOn },
                    title = v.label,
                    hint = if (available) v.hint else "Necesita conexión con el PC",
                    enabled = available,
                    accent = v == Variant.SDR,
                ) { onPick(v) }
                Spacer(Modifier.height(8.dp))
            }
        }
    }
}

@Composable
private fun VariantRow(icon: ImageVector, title: String, hint: String, enabled: Boolean, accent: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(if (accent) Majin.Pink.copy(alpha = 0.12f) else Majin.SurfaceHi)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Start,
    ) {
        Icon(icon, null, tint = if (!enabled) Majin.Faint else if (accent) Majin.Pink else Majin.Text, modifier = Modifier.size(26.dp))
        Spacer(Modifier.width(14.dp))
        Column {
            Text(title, fontWeight = FontWeight.SemiBold, color = if (enabled) Majin.Text else Majin.Faint)
            Text(hint, color = Majin.Muted, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
        }
    }
}
