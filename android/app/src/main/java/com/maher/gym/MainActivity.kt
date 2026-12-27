package com.maher.gym

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject

/** A WebView shell around the gym web app (assets/www), with native alarm, screen-on and file access. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val pickCode = 4711

    companion object {
        @Volatile var visible = false
        private const val HOST = "appassets.local"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#0E0E0E")
        window.navigationBarColor = Color.parseColor("#0E0E0E")
        RestAlarm.ensureChannel(this)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }

        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#0E0E0E"))
        setContentView(web)
        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.allowFileAccess = false
        s.allowContentAccess = false
        s.cacheMode = WebSettings.LOAD_NO_CACHE
        s.mediaPlaybackRequiresUserGesture = false
        s.textZoom = 100
        web.addJavascriptInterface(Bridge(), "Android")
        web.webChromeClient = WebChromeClient() // enables alert / confirm / prompt
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? = serve(r)
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                if (r.url.host == HOST) return false
                // links to other sites open in the browser
                try { startActivity(Intent(Intent.ACTION_VIEW, r.url)) } catch (_: Exception) { }
                return true
            }
        }
        web.loadUrl("https://$HOST/index.html")
    }

    private fun serve(r: WebResourceRequest): WebResourceResponse? {
        val u = r.url
        if (u.host != HOST) return null
        var p = u.path ?: "/index.html"
        if (p == "/" || p.isEmpty()) p = "/index.html"
        return try {
            val stream = assets.open("www$p")
            val mime = when (p.substringAfterLast('.', "").lowercase()) {
                "html" -> "text/html"; "js" -> "application/javascript"; "css" -> "text/css"
                "json" -> "application/json"; "svg" -> "image/svg+xml"; "png" -> "image/png"
                "gif" -> "image/gif"; "ttf" -> "font/ttf"
                else -> "application/octet-stream"
            }
            WebResourceResponse(mime, "utf-8", stream)
        } catch (e: Exception) {
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), java.io.ByteArrayInputStream(ByteArray(0)))
        }
    }

    inner class Bridge {
        @JavascriptInterface fun version(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: "?"

        /** Status and navigation bar color follow the app theme; light=true switches to dark icons. */
        @JavascriptInterface fun bars(color: String, light: Boolean) {
            val c = try { Color.parseColor(color) } catch (_: Exception) { return }
            runOnUiThread {
                window.statusBarColor = c
                window.navigationBarColor = c
                web.setBackgroundColor(c)
                @Suppress("DEPRECATION")
                var f = window.decorView.systemUiVisibility
                f = if (light) f or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    else f and (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR).inv()
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = f
            }
        }

        @JavascriptInterface fun keepOn(on: Boolean) {
            runOnUiThread {
                if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }

        /** A light tick for every step of a ruler; follows the phone's own touch-feedback setting. */
        @JavascriptInterface fun tick() { runOnUiThread { web.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK) } }

        @JavascriptInterface fun restAt(epochMs: String) {
            val at = epochMs.toLongOrNull() ?: return
            if (at > System.currentTimeMillis()) RestAlarm.schedule(this@MainActivity, at)
        }
        @JavascriptInterface fun alarm(epochMs: String, title: String, body: String) {
            val at = epochMs.toLongOrNull() ?: return
            if (at > System.currentTimeMillis()) RestAlarm.schedule(this@MainActivity, at, title, body)
        }
        @JavascriptInterface fun restCancel() { RestAlarm.cancel(this@MainActivity) }

        @JavascriptInterface fun notifGranted(): Boolean =
            Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        @JavascriptInterface fun requestNotif() {
            runOnUiThread { if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1) }
        }

        @JavascriptInterface fun saveFile(name: String, text: String) {
            val cv = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, "application/json")
                put(MediaStore.Downloads.RELATIVE_PATH, "Download")
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv)!!
            contentResolver.openOutputStream(uri)!!.use { it.write(text.toByteArray(Charsets.UTF_8)) }
            runOnUiThread { Toast.makeText(this@MainActivity, "اتحفظ في التنزيلات: $name", Toast.LENGTH_LONG).show() }
        }

        @JavascriptInterface fun pickFile() {
            runOnUiThread {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = "*/*" }
                startActivityForResult(i, pickCode)
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != pickCode) return
        var js = "window.__onImport && window.__onImport(null)"
        if (resultCode == RESULT_OK && data?.data != null) {
            try {
                val text = contentResolver.openInputStream(data.data!!)!!.use { it.readBytes().toString(Charsets.UTF_8) }
                js = "window.__onImport && window.__onImport(" + JSONObject.quote(text) + ")"
            } catch (_: Exception) { }
        }
        web.evaluateJavascript(js, null)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("(function(){return window.__back ? window.__back() : false})()") { r ->
            if (r != "true") finish()
        }
    }

    override fun onResume() {
        super.onResume()
        visible = true
        // timers may have been frozen in the background: let the page catch up
        if (::web.isInitialized) web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null)
    }

    override fun onPause() {
        visible = false
        super.onPause()
    }
}
