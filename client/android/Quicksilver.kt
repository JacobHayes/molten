// What the app has on Android beside its Rust, which calls these by name (`src/android.rs`).
//
// The list of forges is one activity, and the server that is open is another, since a webview keeps one store for all
// its life and each server has a store of its own. One server is open at a time: going to another closes it, and it is
// there at once from what is kept when somebody comes back.
package software.quicksilver

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.OutputStream

abstract class QuicksilverActivity : TauriActivity() {
  /** Android's own way back, which each of the two has an answer of its own to. */
  override val handleBackNavigation = false
  protected var view: WebView? = null

  abstract fun back()

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = back()
    })
  }

  override fun onWebViewCreate(webView: WebView) {
    view = webView
    val name = (webView as RustWebView).id
    if (name != "main" && hasProfiles()) WebViewCompat.setProfile(webView, name)
  }

  // Android may end an app that is out of sight at any time, and has a sign-in only in memory for a while.
  override fun onPause() {
    super.onPause()
    (view as? RustWebView)?.let { profile(it.id)?.cookieManager?.flush() }
  }

  fun toFront() = startActivity(Intent(this, javaClass).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))

  /** Show what is kept of an address, and ask nobody for it. */
  fun loadKept(url: String) {
    view?.settings?.cacheMode = WebSettings.LOAD_CACHE_ONLY
    view?.loadUrl(url)
  }

  fun askAgain() {
    view?.settings?.cacheMode = WebSettings.LOAD_DEFAULT
  }

  private fun hasProfiles() = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
  private fun profile(name: String): Profile? = if (hasProfiles()) ProfileStore.getInstance().getProfile(name) else null

  fun cookies(name: String, url: String): String = profile(name)?.cookieManager?.getCookie(url) ?: ""

  /** Sign out of a server. Its profile is in use until the app ends, so what is in it goes now and the rest with `sweep`. */
  fun forget(name: String) {
    val profile = profile(name) ?: return
    profile.cookieManager.removeAllCookies(null)
    profile.cookieManager.flush()
    profile.webStorage.deleteAllData()
  }

  fun sweep(kept: String) {
    if (!hasProfiles()) return
    val store = ProfileStore.getInstance()
    for (name in store.allProfileNames - kept.split(",").toSet() - Profile.DEFAULT_PROFILE_NAME) {
      try { store.deleteProfile(name) } catch (_: IllegalStateException) { /* It was open since the app was started. */ }
    }
  }

  /** The profiles that anybody is signed in with. */
  fun stores(): String = if (!hasProfiles()) "" else ProfileStore.getInstance().run { allProfileNames.filter { it != Profile.DEFAULT_PROFILE_NAME && getProfile(it)?.cookieManager?.hasCookies() == true }.joinToString(",") }

  private var saving: Pair<Uri, OutputStream>? = null

  /** Begin a file in the phone's downloads. */
  fun saveBegin(name: String): Boolean {
    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, name)
      put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val at = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
    saving = at to (contentResolver.openOutputStream(at) ?: return false)
    return true
  }

  fun saveMore(part: String) {
    saving?.second?.write(Base64.decode(part, Base64.DEFAULT))
  }

  fun saveEnd(isWhole: Boolean) {
    val (at, stream) = saving ?: return
    saving = null
    stream.close()
    if (isWhole) contentResolver.update(at, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) else contentResolver.delete(at, null, null)
    Toast.makeText(this, if (isWhole) "Saved in your downloads" else "The download failed", Toast.LENGTH_SHORT).show()
  }
}

/** The list of forges. */
class MainActivity : QuicksilverActivity() {
  companion object { var here: MainActivity? = null }

  override fun onCreate(savedInstanceState: Bundle?) {
    here = this
    super.onCreate(savedInstanceState)
  }

  override fun onDestroy() {
    if (here == this) here = null
    super.onDestroy()
  }

  override fun back() {
    ServerActivity.here?.toFront() ?: moveTaskToBack(true)
  }
}

/** A server's own screens. */
class ServerActivity : QuicksilverActivity() {
  companion object { var here: ServerActivity? = null }

  override fun onCreate(savedInstanceState: Bundle?) {
    if (MainActivity.here == null) {
      // Android ended the app and brings this one back alone. The app begins with its list, so it begins again.
      startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
      Runtime.getRuntime().exit(0)
    }
    here = this
    super.onCreate(savedInstanceState)
  }

  override fun onDestroy() {
    if (here == this) here = null
    super.onDestroy()
  }

  override fun back() {
    val view = view
    if (view != null && view.canGoBack()) view.goBack() else MainActivity.here?.toFront()
  }
}

/** Takes the links that Android has for the app. It is not to be the list itself, which would close what is open. */
class LinkActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (MainActivity.here != null) Rust.onNewIntent(intent)
    else startActivity(Intent(this, MainActivity::class.java).setAction(Intent.ACTION_VIEW).setData(intent.data))
    finish()
  }
}
