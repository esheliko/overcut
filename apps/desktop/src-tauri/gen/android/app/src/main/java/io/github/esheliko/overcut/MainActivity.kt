package io.github.esheliko.overcut

import android.content.Intent
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var doors: OverCutDoors? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  /** M5 MB-04: the share / save / receive bridge (`OverCutDoors.kt`), found by the page as `window.OverCutAndroid`. */
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    val d = OverCutDoors(this, webView) { runOnUiThread(it) }
    doors = d
    webView.addJavascriptInterface(d, "OverCutAndroid")
    d.handle(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    doors?.handle(intent)
  }
}
