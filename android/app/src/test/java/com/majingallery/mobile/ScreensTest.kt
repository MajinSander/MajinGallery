package com.majingallery.mobile

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.hasSetTextAction
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import coil3.request.crossfade
import com.majingallery.mobile.data.Conn
import com.majingallery.mobile.data.Repository
import com.majingallery.mobile.ui.App
import com.majingallery.mobile.ui.MajinTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File

/**
 * Recorre la app de verdad contra un PC de pega (electron/lib/phone.js con datos de prueba):
 * vincula con el código, sincroniza y saca capturas de cada pantalla en build/screens.
 * Solo corre si MG_TEST_SERVER apunta a la carpeta del servidor de prueba.
 */
@RunWith(AndroidJUnit4::class)
// SDK 28: Robolectric no implementa ImageDecoder y Coil usa BitmapFactory por debajo de Android 10.
@Config(sdk = [28], qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreensTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val server = System.getenv("MG_TEST_SERVER")
    private val out = File("build/screens").apply { mkdirs() }

    private fun settle(ms: Long = 1500) {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) {
            rule.mainClock.advanceTimeBy(50)
            ShadowLooper.idleMainLooper(50, java.util.concurrent.TimeUnit.MILLISECONDS)
            Thread.sleep(25)
        }
    }

    private fun shot(name: String) = rule.onRoot().captureRoboImage(File(out, "$name.png").path)

    private fun waitFor(timeoutMs: Long = 30_000, cond: () -> Boolean) {
        val end = System.currentTimeMillis() + timeoutMs
        while (!cond() && System.currentTimeMillis() < end) settle(200)
        check(cond()) { "Tiempo de espera agotado" }
    }

    @Test
    fun walkthrough() {
        assumeTrue("Sin servidor de prueba", server != null)
        val app = ApplicationProvider.getApplicationContext<MajinApp>()
        val repo = Repository(app)
        // Sin fundido: en Robolectric la animación de Coil no avanza y las imágenes se quedarían a medias.
        coil3.SingletonImageLoader.setUnsafe(app.newImageLoader(app).newBuilder().crossfade(false).build())
        rule.mainClock.autoAdvance = false
        rule.setContent { MajinTheme { App(repo) } }
        settle(4000)
        shot("01-buscando")
        waitFor { rule.onAllNodesWithText("Escribir la IP del PC").fetchSemanticsNodes().isNotEmpty() }
        settle(600)
        shot("02-encontrado")

        // Si la difusión no llega en la JVM, se entra por IP como haría el usuario.
        if (rule.onAllNodesWithText("Vincular").fetchSemanticsNodes().isEmpty()) {
            rule.onNodeWithText("Escribir la IP del PC").performClick()
            settle(600)
            rule.onNode(hasSetTextAction()).performTextReplacement("127.0.0.1")
            settle(300)
        } else {
            rule.onAllNodesWithText("Vincular")[0].performClick()
        }
        if (rule.onAllNodesWithText("Conectar").fetchSemanticsNodes().isNotEmpty()) {
            rule.onNodeWithText("Conectar").performClick()
        }
        val codeFile = File(server!!, "code")
        val before = codeFile.lastModified()
        waitFor { codeFile.lastModified() > before }
        settle(800)
        shot("03-codigo")
        rule.onNode(hasSetTextAction()).performTextInput(codeFile.readText().trim())
        waitFor { repo.state.value.conn == Conn.Online && repo.state.value.library != null }
        waitFor(60_000) { repo.state.value.sync == null }
        settle(9000)
        shot("04-inicio")

        rule.onAllNodesWithText("Sky Kingdoms")[0].performClick()
        settle(8000)
        shot("05-juego")

        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        settle(1200)
        rule.onNodeWithContentDescription("Recientes").performClick()
        settle(8000)
        shot("06-recientes")

        rule.onAllNodesWithText("Neon Ronin")[0].performClick()
        settle(8000)
        shot("07-visor")
        rule.onNodeWithText("Compartir").performClick()
        settle(1500)
        shot("08-compartir")
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        settle(800)
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        settle(1200)
        rule.onNodeWithContentDescription("Favoritos").performClick()
        settle(6000)
        shot("09-favoritos")
    }
}
