package com.majingallery.mobile.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.majingallery.mobile.R
import com.majingallery.mobile.data.ApiException
import com.majingallery.mobile.data.PcAddress
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private sealed interface Step {
    data object Searching : Step
    data class Found(val pcs: List<PcAddress>) : Step
    data class Code(val pc: PcAddress) : Step
    data object Manual : Step
}

/** Primera vez: busca el PC en el Wi-Fi, pide un código y lo vincula. */
@Composable
fun ConnectScreen(onDone: () -> Unit) {
    val repo = LocalRepo.current
    var step by remember { mutableStateOf<Step>(Step.Searching) }
    var attempt by remember { mutableIntStateOf(0) }

    LaunchedEffect(attempt) {
        if (step != Step.Searching) return@LaunchedEffect
        val pcs = repo.discover()
        step = if (pcs.isEmpty()) Step.Found(emptyList()) else Step.Found(pcs)
    }

    Box(Modifier.fillMaxSize().background(Brush.radialGradient(listOf(Majin.PinkDeep.copy(alpha = 0.35f), Majin.Bg), center = Offset(540f, 500f), radius = 1300f))) {
        Column(
            Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(40.dp))
            Radar(searching = step == Step.Searching)
            Spacer(Modifier.height(28.dp))
            Text("MajinGallery", style = MaterialTheme.typography.displaySmall)
            Text("Tus capturas de Steam, en el bolsillo", color = Majin.Muted)
            Spacer(Modifier.height(36.dp))
            AnimatedContent(step, transitionSpec = { (fadeIn(tween(300)) + slideInVertically { it / 6 }) togetherWith fadeOut(tween(150)) }, label = "step") { s ->
                when (s) {
                    Step.Searching -> Text("Buscando MajinGallery en tu Wi-Fi…", color = Majin.Muted, textAlign = TextAlign.Center)
                    is Step.Found -> FoundStep(s.pcs, onPick = { step = Step.Code(it) }, onRetry = { step = Step.Searching; attempt++ }, onManual = { step = Step.Manual })
                    is Step.Code -> CodeStep(s.pc, onBack = { step = Step.Searching; attempt++ }, onDone = onDone)
                    Step.Manual -> ManualStep(onFound = { step = Step.Code(it) }, onBack = { step = Step.Searching; attempt++ })
                }
            }
        }
    }
}

@Composable
private fun Radar(searching: Boolean) {
    val t = rememberInfiniteTransition(label = "radar")
    val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(2200, easing = LinearEasing)), label = "p")
    val glow by t.animateFloat(0.85f, 1.05f, infiniteRepeatable(tween(1400, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "g")
    Box(Modifier.size(220.dp), contentAlignment = Alignment.Center) {
        if (searching) {
            Canvas(Modifier.fillMaxSize()) {
                for (i in 0..2) {
                    val f = (p + i / 3f) % 1f
                    drawCircle(Majin.Pink.copy(alpha = (1f - f) * 0.55f), radius = size.minDimension / 2f * (0.42f + f * 0.58f), style = Stroke(width = 3f))
                }
            }
        }
        Image(painterResource(R.drawable.logo), null, Modifier.size(130.dp).graphicsLayer { scaleX = glow; scaleY = glow })
    }
}

@Composable
private fun FoundStep(pcs: List<PcAddress>, onPick: (PcAddress) -> Unit, onRetry: () -> Unit, onManual: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        if (pcs.isEmpty()) {
            Text("No encuentro el PC", style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(8.dp))
            Text(
                "Comprueba que MajinGallery está abierto en el PC, que «App del móvil» está activado en Ajustes y que el móvil está en el mismo Wi-Fi. La primera vez, Windows pregunta si deja usar la red: acepta en redes privadas.",
                color = Majin.Muted, textAlign = TextAlign.Center, fontSize = 14.sp,
            )
            Spacer(Modifier.height(22.dp))
            GlowButton("Buscar otra vez", onClick = onRetry)
        } else {
            Text(if (pcs.size == 1) "PC encontrado" else "Elige tu PC", style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(14.dp))
            pcs.forEach { pc ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(Majin.SurfaceHi)
                        .border(1.dp, Majin.Pink.copy(alpha = 0.35f), RoundedCornerShape(18.dp))
                        .clickable { onPick(pc) }
                        .padding(18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Computer, null, tint = Majin.Pink, modifier = Modifier.size(30.dp))
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(pc.name, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        Text("${pc.host}:${pc.port}", color = Majin.Muted, fontSize = 13.sp)
                    }
                    Text("Vincular", color = Majin.Pink, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(10.dp))
            }
        }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onManual) {
            Icon(Icons.Outlined.Edit, null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text("Escribir la IP del PC")
        }
    }
}

@Composable
private fun ManualStep(onFound: (PcAddress) -> Unit, onBack: () -> Unit) {
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    var host by remember { mutableStateOf("192.168.1.") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        Text("IP del PC", style = MaterialTheme.typography.titleLarge)
        Spacer(Modifier.height(6.dp))
        Text("La ves en MajinGallery del PC: Ajustes > App del móvil.", color = Majin.Muted, textAlign = TextAlign.Center, fontSize = 14.sp)
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(
            value = host, onValueChange = { host = it.trim(); error = null }, singleLine = true,
            placeholder = { Text("192.168.1.50") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            isError = error != null,
            supportingText = { error?.let { Text(it) } },
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Majin.Pink),
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(12.dp))
        GlowButton(if (busy) "Conectando…" else "Conectar", enabled = !busy && host.length > 6) {
            busy = true
            scope.launch {
                val pc = repo.probe(host)
                busy = false
                if (pc != null) onFound(pc) else error = "No responde. ¿Está MajinGallery abierto en ese PC?"
            }
        }
        TextButton(onClick = onBack) { Text("Volver a buscar") }
    }
}

@Composable
private fun CodeStep(pc: PcAddress, onBack: () -> Unit, onDone: () -> Unit) {
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var requested by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }

    LaunchedEffect(pc) {
        runCatching { repo.requestCode(pc) }.onSuccess { requested = true }.onFailure { error = it.message }
        delay(300)
        runCatching { focus.requestFocus() }
    }

    fun submit() {
        if (code.length != 6 || busy) return
        busy = true
        scope.launch {
            try {
                repo.pair(pc, code)
                onDone()
            } catch (e: ApiException) {
                error = e.message
                code = ""
                if (e.code == 410) { requested = false; runCatching { repo.requestCode(pc) }.onSuccess { requested = true } }
            } catch (e: Exception) {
                error = "No se puede conectar con el PC"
            } finally {
                busy = false
            }
        }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        Text("Código de ${pc.name}", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(
            if (requested) "Te ha salido un aviso en el PC con un código de 6 cifras. También está en MajinGallery > Ajustes > App del móvil."
            else "Pidiendo código al PC…",
            color = Majin.Muted, textAlign = TextAlign.Center, fontSize = 14.sp,
        )
        Spacer(Modifier.height(22.dp))
        BasicTextField(
            value = code,
            onValueChange = { v ->
                code = v.filter { it.isDigit() }.take(6)
                error = null
                if (code.length == 6) submit()
            },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            modifier = Modifier.focusRequester(focus),
            decorationBox = {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    repeat(6) { i ->
                        val ch = code.getOrNull(i)?.toString() ?: ""
                        val on = i == code.length
                        Box(
                            Modifier
                                .size(46.dp, 58.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(Majin.SurfaceHi)
                                .border(2.dp, if (error != null) Color(0xFFFF6B6B) else if (on) Majin.Pink else Majin.Line, RoundedCornerShape(12.dp)),
                            contentAlignment = Alignment.Center,
                        ) { Text(ch, fontSize = 26.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace) }
                    }
                }
            },
        )
        Spacer(Modifier.height(14.dp))
        if (busy) CircularProgressIndicator(color = Majin.Pink, modifier = Modifier.size(26.dp))
        error?.let { Text(it, color = Color(0xFFFF6B6B), textAlign = TextAlign.Center) }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onBack) { Text("Elegir otro PC") }
    }
}
