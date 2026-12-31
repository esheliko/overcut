package io.github.esheliko.overcut

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts

class MainActivity : TauriActivity() {
  private var doors: OverCutDoors? = null

  // The system prompt for notifications (Android 13+), shown when the person turns "Tell me when it's done" on.
  private val notifyPrompt = registerForActivityResult(ActivityResultContracts.RequestPermission()) { doors?.notifyAnswered() }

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
    // M5 lane AN: the phone's font size reaches the page as text zoom (up to 200 % on a Galaxy). The editor's layout is checked up to 130 %
    // (docs/features/theming-i18n.md, "Big text"); above that the top bar and the tool strip collide, so bigger settings stop at 130 %.
    webView.settings.textZoom = (resources.configuration.fontScale * 100).toInt().coerceIn(85, 130)
    val d = OverCutDoors(this, webView) { runOnUiThread(it) }
    doors = d
    d.askNotifications = { if (android.os.Build.VERSION.SDK_INT >= 33) notifyPrompt.launch(android.Manifest.permission.POST_NOTIFICATIONS) else d.notifyAnswered() }
    webView.addJavascriptInterface(d, "OverCutAndroid")
    // Self-update (docs/features/updates.md): check, download and stage newer screens; install a newer APK when the page needs one.
    webView.addJavascriptInterface(OverCutUpdates(this, webView), "OverCutUpdates")
    d.handle(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    doors?.handle(intent)
  }
}
