package io.github.esheliko.overcut

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Context
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * The Android app's OS doors (M5 MB-04, ADR 0023 rule 2), thin on purpose: the page does the thinking
 * (`packages/engine-client/src/mobile-doors.ts` is the only caller and mirrors this API). Files cross in base64 chunks and rest in
 * the app's cache (`cache/out`, `cache/in`); nothing leaves the device except through the share sheet the person picks from.
 */
class OverCutDoors(private val ctx: Context, private val webView: WebView, private val runOnUi: (Runnable) -> Unit) {
  private val out = File(ctx.cacheDir, "out").apply { mkdirs() }
  private val inbox = File(ctx.cacheDir, "in").apply { mkdirs() }
  private val ready = ConcurrentHashMap<String, JSONObject>() // incoming id -> {id, name, type, size}
  private val worker = Executors.newSingleThreadExecutor()
  private val main = Handler(Looper.getMainLooper())

  init {
    // Cache from an earlier run that nobody took or finished.
    out.listFiles()?.forEach { it.deleteRecursively() }
    inbox.listFiles()?.forEach { it.deleteRecursively() }
  }

  private fun safe(name: String): String = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").trim().ifEmpty { "file" }.take(100)
  private fun dir(id: String): File? = if (Regex("[0-9a-f-]{36}").matches(id)) File(out, id) else null

  // ---- Outgoing: share and save ----------------------------------------------------------------------------------------------

  @JavascriptInterface
  fun beginWrite(name: String): String {
    val id = UUID.randomUUID().toString()
    val d = File(out, id).apply { mkdirs() }
    File(d, safe(name)).createNewFile()
    return id
  }

  @JavascriptInterface
  fun writeChunk(id: String, base64: String): Boolean = try {
    val file = dir(id)?.listFiles()?.firstOrNull() ?: return false
    FileOutputStream(file, true).use { it.write(Base64.decode(base64, Base64.DEFAULT)) }
    true
  } catch (e: Exception) { false }

  @JavascriptInterface
  fun share(id: String, mime: String, title: String): Boolean = try {
    val file = dir(id)?.listFiles()?.firstOrNull() ?: return false
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", file)
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mime
      putExtra(Intent.EXTRA_STREAM, uri)
      putExtra(Intent.EXTRA_TITLE, title)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(send, title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    runOnUi(Runnable { ctx.startActivity(chooser) })
    true
  } catch (e: Exception) { false }

  /** `saved`, `unsupported` (before Android 10 the gallery needs a storage permission we do not ask for) or `error`. */
  @JavascriptInterface
  fun saveToGallery(id: String, mime: String, name: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "unsupported"
    return try {
      val file = dir(id)?.listFiles()?.firstOrNull() ?: return "error"
      val (collection, folder) = when {
        mime.startsWith("video/") -> MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) to "Movies/OverCut"
        mime.startsWith("image/") -> MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) to "Pictures/OverCut"
        mime.startsWith("audio/") -> MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) to "Music/OverCut"
        else -> MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) to "Download/OverCut"
      }
      val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, safe(name))
        put(MediaStore.MediaColumns.MIME_TYPE, mime)
        put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
      val resolver = ctx.contentResolver
      val uri = resolver.insert(collection, values) ?: return "error"
      try {
        resolver.openOutputStream(uri)!!.use { o -> file.inputStream().use { it.copyTo(o) } }
        resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
      } catch (e: Exception) {
        resolver.delete(uri, null, null)
        return "error"
      }
      discard(id)
      "saved"
    } catch (e: Exception) { "error" }
  }

  @JavascriptInterface
  fun discard(id: String) { dir(id)?.deleteRecursively() }

  // ---- Keep awake (FU-12) -----------------------------------------------------------------------------------------------------

  /** The WebView's Screen Wake Lock is not reliable in an app shell: while an export runs the page asks for the window flag instead. */
  @JavascriptInterface
  fun keepAwake(on: Boolean) {
    runOnUi(Runnable {
      val w = (ctx as? Activity)?.window ?: return@Runnable
      if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    })
  }

  /** Whether the flag is set right now (read by the CI smoke run). */
  @JavascriptInterface
  fun keepingAwake(): Boolean {
    val w = (ctx as? Activity)?.window ?: return false
    return (w.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0
  }

  // ---- "Tell me when it's done" (a system notification; Android 13+ needs POST_NOTIFICATIONS, asked only when the person turns the option on) ----

  /** Set by MainActivity: shows the system permission prompt. Its answer comes back through `notifyAnswered`. */
  var askNotifications: (() -> Unit)? = null

  /** `granted` or `denied` (before Android 13 the permission is implied; the person may still have switched the app's notifications off). */
  @JavascriptInterface
  fun notifyPermission(): String {
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (!nm.areNotificationsEnabled()) return "denied"
    if (Build.VERSION.SDK_INT < 33) return "granted"
    return if (ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) "granted" else "denied"
  }

  /** Shows the system prompt (nothing happens when it was already answered); the page waits for the `overcut-notify-permission` event. */
  @JavascriptInterface
  fun askNotifyPermission() {
    runOnUi(Runnable {
      val ask = askNotifications
      if (ask == null) notifyAnswered() else try { ask() } catch (e: Exception) { notifyAnswered() }
    })
  }

  fun notifyAnswered() { main.post { webView.evaluateJavascript("window.dispatchEvent(new Event('overcut-notify-permission'))", null) } }

  /** One notification; tapping it brings the app back. False when nothing could be shown (the person said no, or the OS refused). */
  @JavascriptInterface
  fun notifyNow(title: String, body: String): Boolean = try {
    if (notifyPermission() != "granted") false else {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val builder = if (Build.VERSION.SDK_INT >= 26) {
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Export finished", NotificationManager.IMPORTANCE_DEFAULT))
        Notification.Builder(ctx, CHANNEL)
      } else {
        @Suppress("DEPRECATION") Notification.Builder(ctx)
      }
      builder.setSmallIcon(ctx.applicationInfo.icon).setContentTitle(title).setContentText(body).setAutoCancel(true)
      ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.let {
        builder.setContentIntent(PendingIntent.getActivity(ctx, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      }
      nm.notify(NOTIFY_ID, builder.build())
      true
    }
  } catch (e: Exception) { false }

  // ---- Incoming: "Share to OverCut" and "Open with" --------------------------------------------------------------------------

  /** Called from MainActivity with the launch intent and with every new one. Copies in the background, then tells the page. */
  fun handle(intent: Intent?) {
    if (intent == null || intent.getBooleanExtra(HANDLED, false)) return
    val uris = ArrayList<Uri>()
    when (intent.action) {
      Intent.ACTION_VIEW -> intent.data?.let { uris.add(it) }
      Intent.ACTION_SEND -> intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.add(it) }
      Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
      else -> return
    }
    intent.putExtra(HANDLED, true)
    Log.i(TAG, "incoming ${intent.action}: ${uris.size} file(s)")
    if (uris.isEmpty()) return
    worker.execute {
      for (uri in uris) {
        try { copyIn(uri) } catch (e: Exception) { Log.w(TAG, "incoming file skipped: $uri", e) /* a file that cannot be read is skipped; the rest still arrive */ }
      }
      Log.i(TAG, "incoming ready: ${ready.size}")
      main.post { webView.evaluateJavascript("window.dispatchEvent(new Event('overcut-incoming'))", null) }
    }
  }

  private fun copyIn(uri: Uri) {
    val resolver = ctx.contentResolver
    var name = uri.lastPathSegment?.substringAfterLast('/') ?: "shared"
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst() && !c.isNull(0)) name = c.getString(0)
    }
    val id = UUID.randomUUID().toString()
    val file = File(File(inbox, id).apply { mkdirs() }, safe(name))
    resolver.openInputStream(uri)!!.use { i -> FileOutputStream(file).use { i.copyTo(it) } }
    ready[id] = JSONObject().put("id", id).put("name", safe(name)).put("type", resolver.getType(uri) ?: "").put("size", file.length())
  }

  @JavascriptInterface
  fun incomingList(): String = JSONArray(ready.values.toList()).toString()

  @JavascriptInterface
  fun readIncoming(id: String, offset: Long, length: Int): String = try {
    val file = File(inbox, id).listFiles()?.firstOrNull()
    if (file == null || !ready.containsKey(id)) "" else RandomAccessFile(file, "r").use { f ->
      val buf = ByteArray(length)
      f.seek(offset)
      val n = f.read(buf)
      if (n <= 0) "" else Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)
    }
  } catch (e: Exception) { "" }

  @JavascriptInterface
  fun dropIncoming(id: String) {
    ready.remove(id)
    if (Regex("[0-9a-f-]{36}").matches(id)) File(inbox, id).deleteRecursively()
  }

  companion object { private const val TAG = "OverCutDoors"; private const val CHANNEL = "export-finished"; private const val NOTIFY_ID = 4001; private const val HANDLED = "io.github.esheliko.overcut.HANDLED" }
}
