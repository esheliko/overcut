package io.github.esheliko.overcut

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var doors: OverCutDoors? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // M5 lane S (CI smoke): the WebView is inspectable only when `adb shell settings put global overcut_devtools 1` was run.
    // Only the shell or root can write a global setting, so no app and no web page can turn this on.
    if (Settings.Global.getInt(contentResolver, "overcut_devtools", 0) == 1) WebView.setWebContentsDebuggingEnabled(true)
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
