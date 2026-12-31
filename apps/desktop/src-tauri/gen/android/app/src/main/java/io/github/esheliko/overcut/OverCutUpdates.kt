package io.github.esheliko.overcut

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.cert.CertificateFactory
import java.util.concurrent.Executors

/**
 * Self-update (docs/features/updates.md). The page asks (`packages/engine-client/src/app-update.ts` is the only caller); this side downloads,
 * checks and stages, and `src-tauri/src/ota.rs` serves the staged copy at the next page load. Nothing about the person is sent: the
 * requests are plain GETs of our own web deploy (and, for a new Android part, of the GitHub release).
 *
 * Trust: `files.json` must carry a signature (`files.json.sig`, RSA-SHA256) that checks out against the certificate this APK was signed
 * with, so only the holder of the family key can publish an update. Every file must match its SHA-256 in that list. A new APK is checked
 * by Android itself (same package, same signing key, newer version) before it installs.
 */
class OverCutUpdates(private val ctx: Context, private val webView: WebView) {
  companion object {
    /** The bridge this APK offers. Bump together with `shell` in config/app-update.json when the page needs something an older APK lacks. */
    const val SHELL_LEVEL = 1
    const val BASE = "https://overcut-brown.vercel.app"
    private const val TAG = "OverCutUpdates"
    /** On mobile data, an update that needs more than this waits for Wi-Fi. */
    private const val METERED_MAX = 5_000_000L
  }

  private val worker = Executors.newSingleThreadExecutor()
  private val main = Handler(Looper.getMainLooper())
  /** Same folder as Tauri's `app_data_dir()` on Android (`dataDir/<identifier>`), read by ota.rs. */
  private val root = File(File(ctx.dataDir, ctx.packageName), "web-updates")
  private val apkFile = File(File(ctx.cacheDir, "update"), "overcut-update.apk")

  @Volatile private var phase = "idle" // idle | checking | downloading | ready | install | downloading-apk | allow | error
  @Volatile private var progress = 0.0
  @Volatile private var readyBuild = 0L
  @Volatile private var error = ""

  /** CI smoke only: `adb shell settings put global overcut_update_base file:///...` (only the shell or root can write a global setting). */
  private fun base(): String = Settings.Global.getString(ctx.contentResolver, "overcut_update_base")?.trimEnd('/') ?: BASE

  private fun emit() = main.post { webView.evaluateJavascript("window.dispatchEvent(new Event('overcut-update'))", null) }

  private fun set(p: String, err: String = "") { phase = p; error = err; emit() }

  @JavascriptInterface
  fun updateState(): String = JSONObject().apply {
    put("shell", SHELL_LEVEL)
    put("phase", phase)
    put("progress", progress)
    put("ready", readyBuild)
    put("error", error)
  }.toString()

  /** Looks for a newer build than `running` (the page's own build number) and stages it. Ignored while a check runs. */
  @JavascriptInterface
  fun updateCheck(running: Double) {
    if (phase == "checking" || phase == "downloading" || phase == "downloading-apk") return
    set("checking")
    worker.execute {
      try { check(running.toLong()) } catch (e: Exception) { Log.w(TAG, "check failed", e); set("error", e.message ?: "check failed") }
    }
  }

  /** The person tapped Reload: the next page load switches to the staged copy (ota.rs reads the marker). */
  @JavascriptInterface
  fun updateApply(): Boolean {
    if (phase != "ready") return false
    return try { File(root, "switch").writeText("1"); true } catch (e: Exception) { false }
  }

  /** The editor of build `running` has loaded: that copy is good, and older copies but the previous good one can go. */
  @JavascriptInterface
  fun updateGood(running: Double) {
    worker.execute {
      try {
        val p = pointer() ?: return@execute
        if (p.optLong("build") == running.toLong() && !p.optBoolean("good")) {
          p.put("good", true)
          p.put("boots", 0)
          writePointer(p)
        }
        tidy(pointer())
      } catch (e: Exception) { Log.w(TAG, "good failed", e) }
    }
  }

  /** The person tapped Install: download the APK, then hand it to Android's installer. */
  @JavascriptInterface
  fun updateInstall() {
    if (phase != "install" && phase != "allow" && phase != "error") return
    if (Build.VERSION.SDK_INT >= 26 && !ctx.packageManager.canRequestPackageInstalls()) {
      set("allow")
      main.post {
        ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      return
    }
    set("downloading-apk")
    worker.execute {
      try { installApk() } catch (e: Exception) { Log.w(TAG, "install failed", e); set("error", e.message ?: "install failed") }
    }
  }

  // ---- Check and stage ---------------------------------------------------------------------------------------------------------

  @Volatile private var apkUrl = ""

  private fun check(running: Long) {
    val listBytes = fetch("${base()}/app-update/files.json")
    val sig = String(fetch("${base()}/app-update/files.json.sig")).trim()
    if (!verified(listBytes, sig)) throw Exception("files.json is not signed with this app's key")
    val list = JSONObject(String(listBytes))
    val build = list.getLong("build")
    val cur = pointer()
    val skip = cur?.optJSONArray("skip")
    if (build <= running || (skip != null && (0 until skip.length()).any { skip.getLong(it) == build })) { set("idle"); return }
    if (list.optInt("shell", 1) > SHELL_LEVEL) {
      apkUrl = list.optString("apk")
      set(if (apkUrl.startsWith("https://")) "install" else "idle")
      return
    }
    if (cur != null && cur.optLong("build") == build && File(root, "b$build/index.html").isFile) { readyBuild = build; set("ready"); return }
    // A big download (the first update downloads the whole web app once, an engine change about 8 MB) waits for Wi-Fi.
    val files = list.getJSONObject("files")
    if (metered() && bytesToFetch(files, list.optJSONObject("bytes"), cur) > METERED_MAX) { set("idle", "waiting for Wi-Fi"); return }
    stage(build, files, cur, listBytes, sig)
  }

  private fun metered(): Boolean = try {
    (ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).isActiveNetworkMetered
  } catch (e: Exception) { false }

  /** Bytes the update needs from the network: files whose hash differs from the copy in use (sizes from files.json, 1 MB when absent). */
  private fun bytesToFetch(files: JSONObject, sizes: JSONObject?, cur: JSONObject?): Long {
    val have = cur?.optString("dir")?.let { File(root, it) }?.takeIf { it.isDirectory }
    var sum = 0L
    for (name in files.keys()) {
      val old = have?.let { File(it, name) }
      if (old != null && old.isFile && old.length() == (sizes?.optLong(name, -1) ?: -1)) continue // same size: almost surely unchanged
      sum += sizes?.optLong(name, 1_000_000) ?: 1_000_000
    }
    return sum
  }

  private fun stage(build: Long, files: JSONObject, cur: JSONObject?, listBytes: ByteArray, sig: String) {
    set("downloading")
    root.mkdirs()
    val part = File(root, "b$build.part").apply { deleteRecursively(); mkdirs() }
    // Unchanged files are copied from the copy in use (the built-in copy is inside the APK, so the first update downloads everything).
    val have = cur?.optString("dir")?.let { File(root, it) }?.takeIf { it.isDirectory }
    val names = files.keys().asSequence().toList()
    names.forEachIndexed { i, name ->
      if (name.contains("..") || name.startsWith("/") || name.contains('\\')) throw Exception("bad file name $name")
      val sha = files.getString(name)
      val dest = File(part, name).apply { parentFile?.mkdirs() }
      val old = have?.let { File(it, name) }?.takeIf { it.isFile && sha256(it.inputStream()) == sha }
      if (old != null) old.copyTo(dest, overwrite = true)
      else {
        val bytes = fetch("${base()}/${name.split('/').joinToString("/") { Uri.encode(it) }}")
        if (sha256(ByteArrayInputStream(bytes)) != sha) throw Exception("$name does not match its hash")
        dest.writeBytes(bytes)
      }
      progress = (i + 1).toDouble() / names.size
      if (i % 20 == 0) emit()
    }
    // The page reads its own build from this file, so the staged copy carries it too.
    File(part, "app-update").mkdirs()
    File(part, "app-update/files.json").writeBytes(listBytes)
    File(part, "app-update/files.json.sig").writeText(sig)
    val target = File(root, "b$build")
    target.deleteRecursively()
    if (!part.renameTo(target)) throw Exception("could not stage the update")
    val prev = cur?.takeIf { it.optBoolean("good") }?.let { JSONObject().put("build", it.optLong("build")).put("dir", it.optString("dir")) }
      ?: cur?.optJSONObject("prev")
    writePointer(JSONObject().apply {
      put("build", build); put("dir", "b$build"); put("good", false); put("boots", 0)
      put("prev", prev ?: JSONObject.NULL)
      put("skip", cur?.optJSONArray("skip") ?: JSONArray())
    })
    readyBuild = build
    progress = 1.0
    set("ready")
  }

  /** Keeps the copy the pointer names and its previous good copy; anything else (older copies, half downloads) goes. */
  private fun tidy(p: JSONObject?) {
    val keep = setOfNotNull(p?.optString("dir"), p?.optJSONObject("prev")?.optString("dir"), "current.json", "switch")
    root.listFiles()?.forEach { if (it.name !in keep && !it.name.endsWith(".tmp")) it.deleteRecursively() }
  }

  private fun pointer(): JSONObject? = try { JSONObject(File(root, "current.json").readText()) } catch (e: Exception) { null }

  private fun writePointer(p: JSONObject) {
    root.mkdirs()
    val tmp = File(root, "current.json.tmp")
    tmp.writeText(p.toString())
    if (!tmp.renameTo(File(root, "current.json"))) throw Exception("could not write the update pointer")
  }

  // ---- APK ---------------------------------------------------------------------------------------------------------------------

  private fun installApk() {
    if (!apkUrl.startsWith("https://")) throw Exception("no APK address")
    apkFile.parentFile?.mkdirs()
    download(apkUrl, apkFile)
    val pm = ctx.packageManager
    val info = pm.getPackageArchiveInfo(apkFile.path, 0) ?: throw Exception("the download is not an app")
    val mine = pm.getPackageInfo(ctx.packageName, 0)
    @Suppress("DEPRECATION")
    val newer = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode > mine.longVersionCode else info.versionCode > mine.versionCode
    // Android checks the signing key itself; this only stops an APK that is not newer (the release may still be building).
    if (info.packageName != ctx.packageName || !newer) { set("idle"); return }
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", apkFile)
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    main.post { ctx.startActivity(intent) }
    set("install")
  }

  // ---- Helpers -----------------------------------------------------------------------------------------------------------------

  private fun open(url: String): InputStream {
    val u = URL(url)
    if (u.protocol == "file") return u.openStream() // CI smoke (base() override)
    val c = u.openConnection() as HttpURLConnection
    c.connectTimeout = 15000; c.readTimeout = 30000; c.instanceFollowRedirects = true
    c.setRequestProperty("Cache-Control", "no-cache")
    if (c.responseCode != 200) throw Exception("HTTP ${c.responseCode} for $url")
    return c.inputStream
  }

  private fun fetch(url: String): ByteArray = open(url).use { it.readBytes() }

  private fun download(url: String, to: File) { open(url).use { i -> to.outputStream().use { i.copyTo(it) } } }

  private fun sha256(i: InputStream): String = i.use {
    val md = MessageDigest.getInstance("SHA-256")
    val buf = ByteArray(65536)
    while (true) { val n = it.read(buf); if (n < 0) break; md.update(buf, 0, n) }
    md.digest().joinToString("") { b -> "%02x".format(b) }
  }

  /** The public keys of the certificates this APK was signed with. */
  private fun ownKeys(): List<PublicKey> {
    val pm = ctx.packageManager
    val sigs = if (Build.VERSION.SDK_INT >= 28) {
      val info = pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
      info.signingInfo?.apkContentsSigners?.toList() ?: emptyList()
    } else {
      @Suppress("DEPRECATION")
      pm.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNATURES).signatures?.toList() ?: emptyList()
    }
    val cf = CertificateFactory.getInstance("X.509")
    return sigs.map { cf.generateCertificate(ByteArrayInputStream(it.toByteArray())).publicKey }
  }

  private fun verified(data: ByteArray, sigB64: String): Boolean = try {
    val sig = Base64.decode(sigB64, Base64.DEFAULT)
    ownKeys().any { key ->
      Signature.getInstance("SHA256withRSA").run { initVerify(key); update(data); verify(sig) }
    }
  } catch (e: Exception) { false }
}
