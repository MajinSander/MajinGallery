package com.majingallery.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.majingallery.mobile.ui.App
import com.majingallery.mobile.ui.MajinTheme

class MainActivity : ComponentActivity() {
    private val repo get() = (application as MajinApp).repo

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        setContent { MajinTheme { App(repo) } }
    }

    override fun onStart() {
        super.onStart()
        repo.startPolling()
    }

    override fun onStop() {
        super.onStop()
        repo.stopPolling()
    }
}
