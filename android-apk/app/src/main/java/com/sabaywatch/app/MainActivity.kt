package com.sabaywatch.app

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.text.InputType
import android.util.Rational
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var splashOverlay: LinearLayout
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorSubtitle: TextView

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var nicknameDialog: AlertDialog? = null
    private var nicknameCheckCompleted = false

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback ?: return@registerForActivityResult
            filePathCallback = null
            val uris = if (result.resultCode == RESULT_OK) {
                WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            } else {
                null
            }
            callback.onReceiveValue(uris)
        }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var splashDismissed = false
    private var rootPollAttempts = 0
    private var webAppReady = false
    private var pendingAuthNonce: String? = null
    private var pendingAuthPayload: JSONObject? = null
    private var pipEligible = false
    private var pipAspectW = 16
    private var pipAspectH = 9

    private val appUrl: String = BuildConfig.APP_URL
    private val appHost: String? by lazy { Uri.parse(appUrl).host?.lowercase() }
    private val prefs by lazy { getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }

    companion object {
        private const val PREFS_NAME = "sabaywatch_prefs"
        private const val PREF_NICKNAME = "nickname"
        private const val PREF_NICKNAME_SET = "nickname_set"
        private const val MAX_NICKNAME_LEN = 28
    }

    private val splashTimeoutRunnable = Runnable {
        if (!splashDismissed) {
            hideSplash()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#07070D")
        window.navigationBarColor = Color.parseColor("#07070D")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }

        buildLayout()
        setImmersiveMode(true)
        configureWebView()
        setupBackNavigation()

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
            pendingAuthNonce = savedInstanceState.getString("pending_auth_nonce")
            hideSplash()
            mainHandler.postDelayed({
                webAppReady = true
                flushPendingAuthPayload()
            }, 400L)
        } else {
            scheduleSplashTimeout()
            webView.loadUrl(appUrl)
        }
        handleAuthDeepLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAuthDeepLink(intent)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            setImmersiveMode(true)
        }
    }

    private fun buildLayout() {
        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#07070D"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#07070D"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val splashLogo = ImageView(this).apply {
            setImageResource(R.drawable.ic_launcher_foreground)
            layoutParams = LinearLayout.LayoutParams(dp(92), dp(92)).apply {
                bottomMargin = dp(12)
            }
        }

        val splashTitle = TextView(this).apply {
            text = "SabayWatch"
            setTextColor(Color.parseColor("#F5F5F7"))
            textSize = 24f
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            letterSpacing = -0.02f
            gravity = Gravity.CENTER
        }

        val splashSubtitle = TextView(this).apply {
            text = "Loading watch party…"
            setTextColor(Color.parseColor("#71717A"))
            textSize = 12f
            gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, dp(22))
        }

        val splashSpinner = ProgressBar(this).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(Color.parseColor("#8B5CF6"))
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(30))
        }

        splashOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#07070D"))
            visibility = View.VISIBLE
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            addView(splashLogo)
            addView(splashTitle)
            addView(splashSubtitle)
            addView(splashSpinner)
        }

        errorSubtitle = TextView(this).apply {
            setTextColor(Color.parseColor("#A1A1AA"))
            textSize = 13f
            gravity = Gravity.CENTER
            text = "Check your internet connection and try again."
            setPadding(0, dp(8), 0, dp(20))
        }

        val retryBtn = Button(this).apply {
            text = "Retry"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#8B5CF6"))
            setPadding(dp(28), dp(12), dp(28), dp(12))
            isAllCaps = false
            setOnClickListener {
                errorOverlay.visibility = View.GONE
                showSplash()
                webView.loadUrl(appUrl)
            }
        }

        val errorTitle = TextView(this).apply {
            setTextColor(Color.parseColor("#F5F5F7"))
            textSize = 18f
            gravity = Gravity.CENTER
            text = "Unable to connect to SabayWatch"
        }

        errorOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#07070D"))
            setPadding(dp(28), dp(28), dp(28), dp(28))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            addView(errorTitle)
            addView(errorSubtitle)
            addView(retryBtn)
        }

        rootContainer.addView(webView)
        rootContainer.addView(errorOverlay)
        rootContainer.addView(splashOverlay)
        rootContainer.addView(fullscreenContainer)

        setContentView(rootContainer)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            builtInZoomControls = false
            displayZoomControls = false
            setSupportMultipleWindows(false)
        }

        webView.addJavascriptInterface(NativeBridge(), "SabayWatchNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme != "http" && scheme != "https") {
                    openExternal(uri)
                    return true
                }
                val host = uri.host?.lowercase() ?: return true
                if (isAllowedInAppHost(host)) {
                    return false
                }
                openExternal(uri)
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
                if (!splashDismissed && !url.isNullOrBlank()) {
                    val uri = Uri.parse(url)
                    val host = uri.host?.lowercase().orEmpty()
                    val path = uri.path?.lowercase().orEmpty()

                    // Keep the SabayWatch splash covering AI Studio's cookie-check / auth-bridge screen
                    if (host == "accounts.google.com" && path.contains("signin")) {
                        hideSplash()
                        return
                    }
                    if (appHost != null && host == appHost && !path.contains("__cookie_check")) {
                        rootPollAttempts = 0
                        pollForAppReady()
                    }
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    hideSplash()
                    val desc = error?.description?.toString()?.takeIf { it.isNotBlank() }
                        ?: "Connection error. Check your internet and retry."
                    errorSubtitle.text = desc
                    errorOverlay.visibility = View.VISIBLE
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
                fullscreenContainer.visibility = View.VISIBLE
                webView.visibility = View.GONE
                setImmersiveMode(true)
                updatePipParams()
            }

            override fun onHideCustomView() {
                exitCustomFullscreen()
                updatePipParams()
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                val intent = try {
                    fileChooserParams?.createIntent()
                } catch (_: Exception) {
                    null
                } ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "image/*"
                }
                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = null
                    false
                }
            }
        }
    }

    private fun isTrustedUrl(rawUrl: String?): Boolean {
        val host = rawUrl?.let { Uri.parse(it).host?.lowercase() }.orEmpty()
        val primary = appHost
        return (primary != null && (host == primary || host.endsWith(".$primary"))) ||
            host.endsWith(".run.app")
    }

    private fun checkNativeNicknamePopup() {
        if (nicknameCheckCompleted || isFinishing || isDestroyed) return
        val currentUrl = webView.url ?: return
        if (!isTrustedUrl(currentUrl)) return
        val uri = Uri.parse(currentUrl)
        if (uri.getQueryParameter("app_auth") == "1") return

        nicknameCheckCompleted = true
        val nativeSavedName = prefs.getString(PREF_NICKNAME, "").orEmpty().trim()
        val nativeIsSet = prefs.getBoolean(PREF_NICKNAME_SET, false)

        val script = """
            (function(){
              try {
                return JSON.stringify({
                  hasWebModal: !!window.__sabayWatchHasProfileModal,
                  profileSet: localStorage.getItem('sabaywatch_profile_set') === '1',
                  savedName: (localStorage.getItem('sabaywatch_name') || '').trim()
                });
              } catch (e) {
                return JSON.stringify({ hasWebModal: false, profileSet: false, savedName: '' });
              }
            })();
        """.trimIndent()

        webView.evaluateJavascript(script) { raw ->
            if (isFinishing || isDestroyed) return@evaluateJavascript
            val obj = try {
                val decoded = JSONTokener(raw ?: "{}").nextValue() as? String ?: "{}"
                JSONObject(decoded)
            } catch (_: Exception) {
                JSONObject()
            }
            val hasWebModal = obj.optBoolean("hasWebModal", false)
            val profileSet = obj.optBoolean("profileSet", false)
            val webSavedName = obj.optString("savedName", "").trim()

            if (profileSet || webSavedName.isNotEmpty()) {
                val toStore = webSavedName.ifEmpty { nativeSavedName }.take(MAX_NICKNAME_LEN)
                prefs.edit().apply {
                    if (toStore.isNotEmpty()) putString(PREF_NICKNAME, toStore)
                    putBoolean(PREF_NICKNAME_SET, true)
                }.apply()
                return@evaluateJavascript
            }

            if (hasWebModal) {
                if (nativeSavedName.isNotEmpty()) {
                    applyNicknameToWeb(nativeSavedName, reloadIfMissingHook = false)
                }
                return@evaluateJavascript
            }

            if (nativeIsSet && nativeSavedName.isNotEmpty()) {
                applyNicknameToWeb(nativeSavedName, reloadIfMissingHook = true)
                return@evaluateJavascript
            }

            showNativeNicknameDialog(nativeSavedName)
        }
    }

    private fun applyNicknameToWeb(nickname: String, reloadIfMissingHook: Boolean) {
        val clean = nickname.trim().take(MAX_NICKNAME_LEN)
        if (clean.isEmpty()) return
        val quoted = JSONObject.quote(clean)
        val script = """
            (function(){
              try {
                localStorage.setItem('sabaywatch_name', $quoted);
                if (typeof window.__sabayWatchApplyNativeName === 'function') {
                  window.__sabayWatchApplyNativeName($quoted);
                  return 'hook';
                }
                return 'stored';
              } catch (e) {
                return 'error';
              }
            })();
        """.trimIndent()
        webView.evaluateJavascript(script) { raw ->
            if (reloadIfMissingHook && raw?.contains("stored") == true) {
                webView.reload()
            }
        }
    }

    private fun showNativeNicknameDialog(prefill: String) {
        if (isFinishing || isDestroyed) return
        if (nicknameDialog?.isShowing == true) return

        val cardBg = GradientDrawable().apply {
            setColor(Color.parseColor("#0B0B14"))
            cornerRadius = dp(18).toFloat()
            setStroke(dp(1), Color.parseColor("#8B5CF6"))
        }
        val inputBg = GradientDrawable().apply {
            setColor(Color.parseColor("#12121F"))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(1), Color.parseColor("#5B4B9E"))
        }
        val btnBg = GradientDrawable().apply {
            setColor(Color.parseColor("#8B5CF6"))
            cornerRadius = dp(12).toFloat()
        }

        val titleView = TextView(this).apply {
            text = "Set your nickname"
            setTextColor(Color.WHITE)
            textSize = 19f
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        }
        val subtitleView = TextView(this).apply {
            text = "Enter the name friends will see in watch rooms and World Chat."
            setTextColor(Color.parseColor("#A1A1B5"))
            textSize = 13f
            setPadding(0, dp(6), 0, dp(16))
        }
        val input = EditText(this).apply {
            setText(prefill)
            setSelection(text.length)
            hint = "Enter your nickname"
            setHintTextColor(Color.parseColor("#71717A"))
            setTextColor(Color.WHITE)
            textSize = 14f
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            filters = arrayOf(InputFilter.LengthFilter(MAX_NICKNAME_LEN))
            background = inputBg
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        val errorView = TextView(this).apply {
            setTextColor(Color.parseColor("#FCA5A5"))
            textSize = 12f
            visibility = View.GONE
            setPadding(0, dp(8), 0, 0)
        }
        val saveBtn = Button(this).apply {
            text = "Save and continue"
            setTextColor(Color.WHITE)
            isAllCaps = false
            textSize = 14f
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            background = btnBg
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(16)
            }
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            setPadding(dp(22), dp(22), dp(22), dp(22))
            addView(titleView)
            addView(subtitleView)
            addView(input)
            addView(errorView)
            addView(saveBtn)
        }

        val dialog = AlertDialog.Builder(this)
            .setView(container)
            .setCancelable(false)
            .create()
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        dialog.setCanceledOnTouchOutside(false)

        saveBtn.setOnClickListener {
            val clean = input.text.toString().trim().take(MAX_NICKNAME_LEN)
            if (clean.isEmpty()) {
                errorView.text = "Please enter a nickname to continue."
                errorView.visibility = View.VISIBLE
                input.requestFocus()
                return@setOnClickListener
            }
            prefs.edit()
                .putString(PREF_NICKNAME, clean)
                .putBoolean(PREF_NICKNAME_SET, true)
                .apply()
            dialog.dismiss()
            nicknameDialog = null
            applyNicknameToWeb(clean, reloadIfMissingHook = true)
        }

        nicknameDialog = dialog
        dialog.show()
    }

    private fun pollForAppReady() {
        if (splashDismissed) return
        rootPollAttempts += 1
        webView.evaluateJavascript(
            "(function(){var r=document.getElementById('root');return !!(r&&r.children&&r.children.length>0);})()"
        ) { result ->
            if (splashDismissed) return@evaluateJavascript
            if (result == "true" || rootPollAttempts >= 18) {
                webAppReady = true
                flushPendingAuthPayload()
                hideSplash()
                mainHandler.postDelayed({ checkNativeNicknamePopup() }, 250L)
            } else {
                mainHandler.postDelayed({ pollForAppReady() }, 250L)
            }
        }
    }

    private fun showSplash() {
        mainHandler.removeCallbacks(splashTimeoutRunnable)
        splashDismissed = false
        rootPollAttempts = 0
        splashOverlay.alpha = 1f
        splashOverlay.visibility = View.VISIBLE
        scheduleSplashTimeout()
    }

    private fun scheduleSplashTimeout() {
        mainHandler.removeCallbacks(splashTimeoutRunnable)
        mainHandler.postDelayed(splashTimeoutRunnable, 12_000L)
    }

    private fun hideSplash() {
        if (splashDismissed) return
        splashDismissed = true
        mainHandler.removeCallbacks(splashTimeoutRunnable)
        splashOverlay.animate()
            .alpha(0f)
            .setDuration(240L)
            .withEndAction {
                splashOverlay.visibility = View.GONE
            }
            .start()
    }

    private fun isAllowedInAppHost(host: String): Boolean {
        val primary = appHost
        if (primary != null && (host == primary || host.endsWith(".$primary"))) {
            return true
        }
        return host.endsWith(".run.app") ||
            host == "aistudio.google.com" ||
            host == "makersuite.google.com" ||
            host == "accounts.google.com"
    }

    private fun openAuthOverlay(uri: Uri) {
        try {
            val sheetHeightPx = (resources.displayMetrics.heightPixels * 0.78f).toInt().coerceAtLeast(dp(420))
            val colorScheme = CustomTabColorSchemeParams.Builder()
                .setToolbarColor(Color.parseColor("#0D0D14"))
                .setNavigationBarColor(Color.parseColor("#0D0D14"))
                .build()
            val customTabsIntent = CustomTabsIntent.Builder()
                .setColorScheme(CustomTabsIntent.COLOR_SCHEME_DARK)
                .setDefaultColorSchemeParams(colorScheme)
                .setInitialActivityHeightPx(sheetHeightPx, CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
                .setUrlBarHidingEnabled(true)
                .setShowTitle(false)
                .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
                .build()
            // Launch inside the current activity task so it renders as an overlay sheet and closes automatically on sabaywatch://auth return
            customTabsIntent.launchUrl(this@MainActivity, uri)
        } catch (_: Exception) {
            openExternal(uri)
        }
    }

    private fun openExternal(uri: Uri) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (_: Exception) {
            // No handler installed for this URI scheme
        }
    }

    private fun setImmersiveMode(enabled: Boolean) {
        WindowCompat.setDecorFitsSystemWindows(window, !enabled)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (enabled) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun exitCustomFullscreen() {
        val view = customView ?: return
        fullscreenContainer.removeView(view)
        fullscreenContainer.visibility = View.GONE
        webView.visibility = View.VISIBLE
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        setImmersiveMode(true)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    private fun generateAuthNonce(): String {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    private fun parseFragmentOrQuery(uri: Uri): Map<String, String> {
        val result = mutableMapOf<String, String>()
        val rawFragment = uri.encodedFragment.orEmpty()
        if (rawFragment.isNotBlank()) {
            rawFragment.split("&").forEach { pair ->
                val idx = pair.indexOf('=')
                if (idx > 0) {
                    val key = Uri.decode(pair.substring(0, idx))
                    val value = Uri.decode(pair.substring(idx + 1))
                    result[key] = value
                }
            }
        }
        if (result.isEmpty()) {
            uri.queryParameterNames.forEach { name ->
                uri.getQueryParameter(name)?.let { result[name] = it }
            }
        }
        return result
    }

    private fun handleAuthDeepLink(incoming: Intent?) {
        val uri = incoming?.data ?: return
        if (uri.scheme?.lowercase() != "sabaywatch" || uri.host?.lowercase() != "auth") {
            return
        }
        incoming.data = null
        val params = parseFragmentOrQuery(uri)
        val returnedNonce = params["nonce"].orEmpty()
        val expectedNonce = pendingAuthNonce
        if (expectedNonce.isNullOrBlank() || returnedNonce != expectedNonce) {
            return
        }
        val idToken = params["id_token"].orEmpty()
        val accessToken = params["access_token"].orEmpty()
        if (idToken.isBlank() && accessToken.isBlank()) {
            return
        }
        pendingAuthNonce = null
        pendingAuthPayload = JSONObject().apply {
            put("idToken", idToken)
            put("accessToken", accessToken)
        }
        flushPendingAuthPayload()
    }

    private fun flushPendingAuthPayload() {
        val payload = pendingAuthPayload ?: return
        if (!webAppReady) return
        val currentHost = webView.url?.let { Uri.parse(it).host?.lowercase() }.orEmpty()
        val primary = appHost
        val trusted = (primary != null && (currentHost == primary || currentHost.endsWith(".$primary"))) ||
            currentHost.endsWith(".run.app")
        if (!trusted) return

        pendingAuthPayload = null
        val jsonLiteral = JSONObject.quote(payload.toString())
        mainHandler.post {
            webView.evaluateJavascript(
                "(function(){try{var p=JSON.parse($jsonLiteral);if(typeof window.__sabayWatchCompleteAppAuth==='function'){window.__sabayWatchCompleteAppAuth(p);}else{window.__sabayWatchPendingAuth=p;}}catch(e){}})();",
                null
            )
        }
    }

    private inner class NativeBridge {
        @JavascriptInterface
        fun setOrientation(mode: String?) {
            val target = when (mode?.lowercase()) {
                "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                "auto" -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                else -> return
            }
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                val currentHost = webView.url?.let { Uri.parse(it).host?.lowercase() }.orEmpty()
                val primary = appHost
                val trusted = (primary != null && (currentHost == primary || currentHost.endsWith(".$primary"))) ||
                    currentHost.endsWith(".run.app")
                if (!trusted) return@post
                requestedOrientation = target
            }
        }

        @JavascriptInterface
        fun startGoogleSignIn() {
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                val currentHost = webView.url?.let { Uri.parse(it).host?.lowercase() }.orEmpty()
                val primary = appHost
                val trusted = (primary != null && (currentHost == primary || currentHost.endsWith(".$primary"))) ||
                    currentHost.endsWith(".run.app")
                if (!trusted) return@post

                val nonce = generateAuthNonce()
                pendingAuthNonce = nonce
                val authUri = Uri.parse(appUrl).buildUpon()
                    .appendQueryParameter("app_auth", "1")
                    .appendQueryParameter("app_nonce", nonce)
                    .build()
                openAuthOverlay(authUri)
            }
        }

        @JavascriptInterface
        fun setPipState(eligible: Boolean, width: Int, height: Int) {
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                val currentHost = webView.url?.let { Uri.parse(it).host?.lowercase() }.orEmpty()
                val primary = appHost
                val trusted = (primary != null && (currentHost == primary || currentHost.endsWith(".$primary"))) ||
                    currentHost.endsWith(".run.app")
                if (!trusted) return@post

                pipEligible = eligible
                if (width > 0 && height > 0) {
                    pipAspectW = width
                    pipAspectH = height
                }
                updatePipParams()
            }
        }

        @JavascriptInterface
        fun onProfileSaved(name: String?) {
            val clean = name?.trim()?.take(MAX_NICKNAME_LEN).orEmpty()
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                if (!isTrustedUrl(webView.url)) return@post
                prefs.edit().apply {
                    if (clean.isNotEmpty()) putString(PREF_NICKNAME, clean)
                    putBoolean(PREF_NICKNAME_SET, true)
                }.apply()
                nicknameDialog?.dismiss()
                nicknameDialog = null
            }
        }
    }

    private fun buildPipParams(): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val builder = PictureInPictureParams.Builder()
        // Clamp aspect ratio within Android's required PiP bounds (0.418 to 2.39)
        val rawRatio = if (pipAspectH > 0) pipAspectW.toFloat() / pipAspectH.toFloat() else (16f / 9f)
        val ratio = when {
            rawRatio < 0.45f -> Rational(9, 16)
            rawRatio > 2.35f -> Rational(21, 9)
            pipAspectW > 0 && pipAspectH > 0 -> Rational(pipAspectW.coerceAtMost(2000), pipAspectH.coerceAtMost(2000))
            else -> Rational(16, 9)
        }
        builder.setAspectRatio(ratio)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(false)
            builder.setSeamlessResizeEnabled(true)
        }
        return builder.build()
    }

    private fun updatePipParams() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                buildPipParams()?.let { setPictureInPictureParams(it) }
            } catch (_: Exception) {
                // Device may disallow PiP in certain windowing modes
            }
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        mainHandler.post {
            if (customView != null) {
                exitCustomFullscreen()
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                buildPipParams()?.let { enterPictureInPictureMode(it) }
            } catch (_: Exception) {
                // Ignore if PiP is blocked by device settings
            }
        }
    }

    private fun buildPipIsolationJs(active: Boolean): String {
        if (!active) {
            return """
                (function() {
                  try {
                    document.documentElement.classList.remove('sabaywatch-pip');
                    var oldStyle = document.getElementById('sabaywatch-native-pip-style');
                    if (oldStyle && oldStyle.parentNode) oldStyle.parentNode.removeChild(oldStyle);
                    var hidden = document.querySelectorAll('[data-sw-pip-hide]');
                    for (var i = 0; i < hidden.length; i++) hidden[i].removeAttribute('data-sw-pip-hide');
                    var chains = document.querySelectorAll('[data-sw-pip-chain]');
                    for (var j = 0; j < chains.length; j++) chains[j].removeAttribute('data-sw-pip-chain');
                    var vids = document.querySelectorAll('[data-sw-pip-video]');
                    for (var k = 0; k < vids.length; k++) vids[k].removeAttribute('data-sw-pip-video');
                    if (typeof window.__sabayWatchOnPipChange === 'function') {
                      window.__sabayWatchOnPipChange(false);
                    }
                  } catch (e) {}
                })();
            """.trimIndent()
        }
        return """
            (function() {
              try {
                var oldStyle = document.getElementById('sabaywatch-native-pip-style');
                if (oldStyle && oldStyle.parentNode) oldStyle.parentNode.removeChild(oldStyle);
                var hidden = document.querySelectorAll('[data-sw-pip-hide]');
                for (var i = 0; i < hidden.length; i++) hidden[i].removeAttribute('data-sw-pip-hide');
                var chains = document.querySelectorAll('[data-sw-pip-chain]');
                for (var j = 0; j < chains.length; j++) chains[j].removeAttribute('data-sw-pip-chain');
                var vids = document.querySelectorAll('[data-sw-pip-video]');
                for (var k = 0; k < vids.length; k++) vids[k].removeAttribute('data-sw-pip-video');

                var allVideos = Array.prototype.slice.call(document.querySelectorAll('video'));
                var video = null;
                for (var a = 0; a < allVideos.length; a++) {
                  var v = allVideos[a];
                  if (!v.paused && !v.ended && (v.currentSrc || v.src)) { video = v; break; }
                }
                if (!video) {
                  for (var b = 0; b < allVideos.length; b++) {
                    var v2 = allVideos[b];
                    if (v2.currentSrc || v2.src) { video = v2; break; }
                  }
                }
                if (!video && allVideos.length > 0) video = allVideos[0];

                if (video) {
                  document.documentElement.classList.add('sabaywatch-pip');
                  var style = document.createElement('style');
                  style.id = 'sabaywatch-native-pip-style';
                  style.textContent =
                    'html.sabaywatch-pip, html.sabaywatch-pip body {' +
                    '  background: #000 !important; margin: 0 !important; padding: 0 !important;' +
                    '  overflow: hidden !important; width: 100vw !important; height: 100vh !important;' +
                    '}' +
                    'html.sabaywatch-pip [data-sw-pip-hide] {' +
                    '  display: none !important; visibility: hidden !important;' +
                    '}' +
                    'html.sabaywatch-pip [data-sw-pip-chain] {' +
                    '  position: static !important; transform: none !important; filter: none !important;' +
                    '  backdrop-filter: none !important; opacity: 1 !important; visibility: visible !important;' +
                    '  overflow: visible !important; clip: auto !important; clip-path: none !important;' +
                    '  contain: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important;' +
                    '  max-width: none !important; max-height: none !important;' +
                    '  width: 100% !important; height: 100% !important;' +
                    '  left: auto !important; top: auto !important; right: auto !important; bottom: auto !important;' +
                    '  background: #000 !important; pointer-events: none !important; z-index: auto !important;' +
                    '}' +
                    'html.sabaywatch-pip video[data-sw-pip-video] {' +
                    '  position: fixed !important; inset: 0 !important;' +
                    '  top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important;' +
                    '  width: 100vw !important; height: 100vh !important;' +
                    '  max-width: 100vw !important; max-height: 100vh !important;' +
                    '  margin: 0 !important; padding: 0 !important; border-radius: 0 !important;' +
                    '  object-fit: contain !important; background: #000 !important;' +
                    '  opacity: 1 !important; visibility: visible !important; display: block !important;' +
                    '  z-index: 2147483647 !important;' +
                    '}';
                  (document.head || document.documentElement).appendChild(style);

                  video.setAttribute('data-sw-pip-video', '1');
                  var cur = video;
                  while (cur && cur !== document.body && cur !== document.documentElement) {
                    var parent = cur.parentElement;
                    if (!parent) break;
                    var kids = parent.children;
                    for (var c = 0; c < kids.length; c++) {
                      var sib = kids[c];
                      var tag = sib.tagName;
                      if (sib !== cur && tag !== 'SCRIPT' && tag !== 'STYLE' && tag !== 'LINK') {
                        sib.setAttribute('data-sw-pip-hide', '1');
                      }
                    }
                    if (parent !== document.body && parent !== document.documentElement) {
                      parent.setAttribute('data-sw-pip-chain', '1');
                    }
                    cur = parent;
                  }
                }

                if (typeof window.__sabayWatchOnPipChange === 'function') {
                  window.__sabayWatchOnPipChange(true);
                }
              } catch (e) {}
            })();
        """.trimIndent()
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            splashOverlay.visibility = View.GONE
            errorOverlay.visibility = View.GONE
            // Ensure the main WebView remains visible during PiP so HTML5 video elements render correctly without black screens
            fullscreenContainer.visibility = View.GONE
            webView.visibility = View.VISIBLE
        } else {
            setImmersiveMode(true)
            webView.onResume()
        }
        val script = buildPipIsolationJs(isInPictureInPictureMode)
        mainHandler.post {
            webView.evaluateJavascript(script, null)
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    customView != null -> exitCustomFullscreen()
                    webView.canGoBack() -> webView.goBack()
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })
    }

    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
        pendingAuthNonce?.let { outState.putString("pending_auth_nonce", it) }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
        // Keep WebView rendering and audio alive while visible inside Android PiP
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !isInPictureInPictureMode) {
            webView.onPause()
        }
    }

    override fun onStop() {
        super.onStop()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode) {
            webView.onPause()
        }
    }

    override fun onResume() {
        super.onResume()
        setImmersiveMode(true)
        webView.onResume()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        nicknameDialog?.dismiss()
        nicknameDialog = null
        exitCustomFullscreen()
        webView.removeJavascriptInterface("SabayWatchNative")
        webView.destroy()
        super.onDestroy()
    }
}
