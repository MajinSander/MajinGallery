package com.majingallery.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.DownloadForOffline
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.majingallery.mobile.BuildConfig
import com.majingallery.mobile.data.Conn

@Composable
fun SettingsScreen() {
    val repo = LocalRepo.current
    val nav = LocalNav.current
    val state by repo.state.collectAsState()
    var autoFull by remember { mutableStateOf(repo.autoFull) }
    val used = remember(state.filesRev) { repo.storageUsed() }
    val lib = state.library
    val savedFull = remember(state.filesRev, lib) { lib?.items?.count { repo.hasFull(it.id) } ?: 0 }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding().navigationBarsPadding().padding(bottom = 24.dp)) {
        Row(Modifier.padding(start = 4.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Volver") }
            Text("Ajustes", style = MaterialTheme.typography.headlineSmall)
        }

        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(48.dp).clip(RoundedCornerShape(14.dp)).background(Majin.Glow), contentAlignment = Alignment.Center) {
                    Icon(Icons.Outlined.Computer, null, tint = Color.White)
                }
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(state.pc?.name ?: "Sin PC", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Text(state.pc?.let { "${it.host}:${it.port}" } ?: "", color = Majin.Muted, fontSize = 13.sp)
                    Spacer(Modifier.height(4.dp))
                    ConnChip(state)
                }
            }
            lib?.let {
                Spacer(Modifier.height(12.dp))
                Text("${plural(it.games.size, "juego", "juegos")} · ${plural(it.items.size, "captura", "capturas")} · MajinGallery ${it.version ?: ""}", color = Majin.Muted, fontSize = 13.sp)
            }
        }

        Section("Sincronización")
        Row1(Icons.Outlined.Sync, "Actualizar ahora", "Se actualiza sola cada 15 s con el PC encendido", enabled = state.conn != Conn.NoPc) { repo.refresh() }
        Row(Modifier.fillMaxWidth().clickable { autoFull = !autoFull; repo.autoFull = autoFull }.padding(horizontal = 20.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.DownloadForOffline, null, tint = Majin.Pink)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text("Guardar todo a resolución completa", fontWeight = FontWeight.SemiBold)
                Text("Si no, se guardan las miniaturas y las que abres. Las completas ocupan bastante más.", color = Majin.Muted, fontSize = 12.sp)
            }
            Switch(autoFull, onCheckedChange = { autoFull = it; repo.autoFull = it }, colors = SwitchDefaults.colors(checkedTrackColor = Majin.Pink))
        }

        Section("Almacenamiento")
        Card {
            Text(bytes(used), fontWeight = FontWeight.ExtraBold, fontSize = 26.sp)
            Text("ocupa la galería en el móvil · $savedFull de ${lib?.items?.size ?: 0} a resolución completa", color = Majin.Muted, fontSize = 13.sp)
        }
        Row1(Icons.Outlined.DeleteSweep, "Liberar imágenes completas", "Deja las miniaturas; las completas se vuelven a bajar al abrirlas") { repo.clearFull() }

        Section("Vinculación")
        Row1(Icons.Outlined.LinkOff, "Desvincular este móvil", "Lo guardado se queda; para volver a ver lo nuevo tendrás que vincularlo otra vez", danger = true) {
            repo.unpair()
            nav.go(Route.Connect)
        }

        Spacer(Modifier.height(24.dp))
        Text("MajinGallery para Android ${BuildConfig.VERSION_NAME}", color = Majin.Faint, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 20.dp))
    }
}

@Composable
private fun Card(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).clip(RoundedCornerShape(20.dp)).background(Majin.Surface).padding(18.dp)) { content() }
}

@Composable
private fun Section(title: String) {
    Text(title.uppercase(), style = MaterialTheme.typography.labelSmall, color = Majin.Pink, modifier = Modifier.padding(start = 20.dp, top = 22.dp, bottom = 6.dp))
}

@Composable
private fun Row1(icon: ImageVector, title: String, hint: String, enabled: Boolean = true, danger: Boolean = false, onClick: () -> Unit) {
    val c = if (danger) Color(0xFFFF6B6B) else Majin.Pink
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).padding(horizontal = 20.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = if (enabled) c else Majin.Faint)
        Spacer(Modifier.width(16.dp))
        Column {
            Text(title, fontWeight = FontWeight.SemiBold, color = if (danger) c else Majin.Text)
            Text(hint, color = Majin.Muted, fontSize = 12.sp)
        }
    }
}
