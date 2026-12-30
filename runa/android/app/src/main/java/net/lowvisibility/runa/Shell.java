package net.lowvisibility.runa;

import android.annotation.SuppressLint;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadLocalRandom;
import org.json.JSONObject;

// Окно руны: страница с адреса https://runa.invalid, которого нет в сети — все её файлы отдаёт само приложение из
// подписанного выпуска. Запросы к почте (/q/…) страница передаёт сюда (shell.js), и они уходят своей дорожкой Tor
// на адрес .onion почты. Прочий трафик WebView заперт: прокси в никуда, без WebRTC и WebSocket.
@SuppressLint("SetJavaScriptEnabled")
final class Shell {
    static final String ORIGIN = "https://runa.invalid";
    static final String SITE = "https://lowvisibility.net";
    private static final Set<String> HOSTS = new java.util.HashSet<>(java.util.Arrays.asList("lowvisibility.net", "api.lowvisibility.net"));
    private static final Map<String, String> TYPES = new HashMap<>();
    static {
        String[][] t = { { "html", "text/html" }, { "js", "text/javascript" }, { "mjs", "text/javascript" }, { "css", "text/css" }, { "json", "application/json" },
            { "webmanifest", "application/manifest+json" }, { "svg", "image/svg+xml" }, { "png", "image/png" }, { "webp", "image/webp" }, { "ico", "image/x-icon" },
            { "woff2", "font/woff2" }, { "txt", "text/plain" } };
        for (String[] x : t) TYPES.put(x[0], x[1]);
    }

    interface Host { void note(); void saved(String name, boolean ok); void fileChooser(android.webkit.ValueCallback<Uri[]> cb, android.webkit.WebChromeClient.FileChooserParams p); void camera(android.webkit.PermissionRequest r); }

    private final RunaApp app;
    private final ExecutorService pool = new java.util.concurrent.ThreadPoolExecutor(0, 128, 60, java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.SynchronousQueue<>());
    private final Handler ui = new Handler(Looper.getMainLooper());
    final WebView view;
    Host host;

    static boolean supported() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
            && WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE);
    }

    Shell(RunaApp a, Context ctx) throws Exception {
        app = a;
        ProxyController.getInstance().setProxyOverride(new ProxyConfig.Builder().addProxyRule("127.0.0.1:9").removeImplicitRules().build(), Runnable::run, () -> { });
        view = new WebView(ctx) {
            @Override public InputConnection onCreateInputConnection(EditorInfo out) {
                InputConnection c = super.onCreateInputConnection(out);
                out.imeOptions |= EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING;
                return c;
            }
        };
        view.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        view.setBackgroundColor(0xff0b0b0a);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSaveFormData(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSafeBrowsingEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        Set<String> origin = Collections.singleton(ORIGIN);
        // «*»: пустые и запертые фреймы чужого происхождения тоже должны остаться без WebRTC
        WebViewCompat.addDocumentStartJavaScript(view, Release.readAsset(ctx.getAssets(), "shell.js"), Collections.singleton("*"));
        WebViewCompat.addWebMessageListener(view, "runaNet", origin, this::onMessage);
        view.setWebViewClient(new Client());
        view.setWebChromeClient(new Chrome());
        view.setDownloadListener((url, ua, cd, mime, len) -> { });
    }

    void open() { view.loadUrl(ORIGIN + "/app.html"); }

    private void onMessage(WebView v, WebMessageCompat msg, Uri src, boolean main, JavaScriptReplyProxy reply) {
        if (!main || src == null || !ORIGIN.equals(src.getScheme() + "://" + src.getHost()) || msg.getData() == null) return;
        JSONObject d;
        try { d = new JSONObject(msg.getData()); } catch (Exception e) { return; }
        switch (d.optString("t")) {
            case "q":
                try { pool.execute(() -> answer(d, reply)); }
                catch (java.util.concurrent.RejectedExecutionException e) { reply.postMessage("{\"id\":" + d.optInt("id") + ",\"e\":\"занято\"}"); }
                break;
            case "wipe":
                try { pool.execute(() -> wipe(d, reply)); } catch (java.util.concurrent.RejectedExecutionException ignored) { }
                break;
            case "note": if (host != null) host.note(); else app.note(); break;
            case "save": try { pool.execute(() -> save(d)); } catch (java.util.concurrent.RejectedExecutionException ignored) { } break;
            default: break;
        }
    }

    private void answer(JSONObject d, JavaScriptReplyProxy reply) {
        long t0 = System.currentTimeMillis();
        JSONObject out = new JSONObject();
        try {
            out.put("id", d.getInt("id"));
            String path = d.getString("p"), method = d.getString("m");
            if (!path.matches("/q/[a-z0-9/_-]{1,40}(\\?[A-Za-z0-9=&_.-]{0,300})?") || !(method.equals("GET") || method.equals("POST") || method.equals("HEAD"))) throw new Exception("запрос не к почте");
            String onion = app.onion();
            Tor tor = app.tor;
            int port = tor.port;
            if (onion == null || port <= 0) throw new Exception("tor ещё не готов");
            JSONObject h = d.optJSONObject("h");
            Map<String, String> headers = new LinkedHashMap<>();
            int lane = ThreadLocalRandom.current().nextInt(Tor.LANES);
            if (h != null) for (java.util.Iterator<String> it = h.keys(); it.hasNext(); ) {
                String k = it.next(), val = h.getString(k), lk = k.toLowerCase();
                if (lk.equals("x-runa-lane")) { if (val.matches("\\d{1,2}")) lane = Integer.parseInt(val) % Tor.LANES; }
                else if (lk.equals("content-type") || lk.equals("x-q-token")) { if (val.matches("[\\x20-\\x7e]{1,200}")) headers.put(k, val); }
            }
            headers.put("Origin", SITE);
            byte[] body = d.isNull("b") ? null : Base64.getDecoder().decode(d.getString("b"));
            if (body == null && method.equals("POST")) body = new byte[0];
            Uri u = Uri.parse(onion);
            OnionHttp.Res r = OnionHttp.request(port, "lane" + lane, u.getHost(), 80, false, method, path, headers, body, 110000, OnionHttp.MAX_MAIL);
            out.put("s", r.status);
            JSONObject rh = new JSONObject();
            for (Map.Entry<String, String> e : r.headers.entrySet()) if (e.getKey().equals("content-type") || e.getKey().startsWith("x-q-")) rh.put(e.getKey(), e.getValue());
            rh.put("x-runa-via", "onion-lane-" + lane);
            out.put("h", rh);
            out.put("b", Base64.getEncoder().encodeToString(r.body));
        } catch (Exception | OutOfMemoryError e) {
            out.remove("b");
            try { out.put("e", e.getMessage() == null ? "нет связи" : e.getMessage()); } catch (Exception ignored) { }
        }
        if (BuildConfig.DEBUG) android.util.Log.d("runa-q", d.optString("p") + " " + (System.currentTimeMillis() - t0) + "ms " + out.optInt("s", -1) + " " + out.optString("e", "") + " " + (out.optJSONObject("h") == null ? "" : out.optJSONObject("h").optString("x-runa-via")));
        String text = out.toString();
        ui.post(() -> { try { reply.postMessage(text); } catch (Exception ignored) { } });
    }

    // «Стереть всё» до диска. Страница стирает хранилище сама, но WebView ещё держит стёртое в своих файлах: чистим и их. Пометка переживает
    // убитое приложение. Пока она есть, страница руны не открывается, иначе следующая чистка задела бы уже новый профиль.
    private File flag() { return new File(app.getFilesDir(), "wipe.flag"); }

    private void wipe(JSONObject d, JavaScriptReplyProxy reply) {
        boolean ok = false;
        try {
            if (d.optString("step").equals("finish")) { ok = purge(); app.newTrack(); }
            else { try (java.io.FileOutputStream o = new java.io.FileOutputStream(flag())) { o.write(1); o.getFD().sync(); } ok = true; }
        } catch (Exception ignored) { }
        String text = "{\"id\":" + d.optInt("id") + ",\"s\":" + (ok ? 200 : 500) + "}";
        ui.post(() -> { try { reply.postMessage(text); } catch (Exception ignored) { } });
    }

    private boolean cleaned() { try { return purge(); } catch (Exception e) { return false; } }

    private synchronized boolean purge() throws Exception {
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        ui.post(() -> {
            android.webkit.WebStorage.getInstance().deleteAllData();
            view.clearCache(true);
            view.clearFormData();
            ui.postDelayed(done::countDown, 2000);           // своего «готово» у deleteAllData нет
        });
        if (!done.await(10, java.util.concurrent.TimeUnit.SECONDS)) return false;
        return flag().delete() || !flag().exists();
    }

    private void save(JSONObject d) {
        String name = d.optString("name", "file").replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
        if (name.isEmpty() || name.length() > 120) name = "file";
        boolean ok = false;
        try {
            byte[] b = Base64.getDecoder().decode(d.getString("b"));
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            cv.put(MediaStore.MediaColumns.MIME_TYPE, d.optString("mime", "application/octet-stream"));
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS);
            Uri dst = app.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (dst != null) try (OutputStream o = app.getContentResolver().openOutputStream(dst)) { o.write(b); ok = true; }
        } catch (Exception ignored) { }
        final String n = name;
        final boolean done = ok;
        ui.post(() -> { if (host != null) host.saved(n, done); });
    }

    private WebResourceResponse local(String path) {
        Release rel = app.release;
        String name = path.replaceFirst("^/+", "");
        if (name.isEmpty()) name = "app.html";
        if (name.equals("index.html")) name = "app.html";
        if (name.equals("app.html") && flag().exists() && !cleaned()) return text(503, "text/html", "<meta charset=utf-8>не удалось дочистить хранилище. закрой руну совсем и открой ещё раз.", null);
        if (name.equals("session.html")) return text(200, "text/html", SESSION, "default-src 'none'; style-src 'unsafe-inline'");
        if (!Release.safeName(name) || !rel.has(name)) return text(404, "text/plain", "нет в выпуске", null);
        try {
            byte[] b = rel.read(app.getAssets(), name);
            if (rel.files.containsKey(name) && !Release.sha256Hex(b).equals(rel.files.get(name))) return text(500, "text/plain", "файл не сходится с подписью", null);
            String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase();
            String mime = TYPES.getOrDefault(ext, "application/octet-stream");
            Map<String, String> h = new LinkedHashMap<>(rel.headers);
            h.put("X-Content-Type-Options", "nosniff");
            h.put("Cache-Control", "no-store");
            h.put("Access-Control-Allow-Origin", ORIGIN);
            WebResourceResponse r = new WebResourceResponse(mime, mime.startsWith("text/") || mime.endsWith("json") || mime.endsWith("javascript") ? "utf-8" : null, new ByteArrayInputStream(b));
            r.setStatusCodeAndReasonPhrase(200, "OK");
            r.setResponseHeaders(h);
            return r;
        } catch (Exception e) { return text(404, "text/plain", "нет", null); }
    }

    private WebResourceResponse remote(Uri u) {
        Tor tor = app.tor;
        if (tor.port <= 0) return text(503, "text/plain", "tor ещё не готов", null);
        try {
            Map<String, String> h = new LinkedHashMap<>();
            h.put("Origin", SITE);
            String path = u.getEncodedPath() + (u.getEncodedQuery() == null ? "" : "?" + u.getEncodedQuery());
            OnionHttp.Res r = OnionHttp.request(tor.port, "web", u.getHost(), 443, true, "GET", path, h, null, 60000, OnionHttp.MAX_MAIL);
            String ct = r.headers.getOrDefault("content-type", "application/octet-stream");
            String mime = ct.split(";")[0].trim();
            Map<String, String> out = new LinkedHashMap<>();
            out.put("Access-Control-Allow-Origin", ORIGIN);
            out.put("Cache-Control", "no-store");
            WebResourceResponse w = new WebResourceResponse(mime, null, new ByteArrayInputStream(r.body));
            w.setStatusCodeAndReasonPhrase(r.status, r.status < 400 ? "OK" : "ERR");
            w.setResponseHeaders(out);
            return w;
        } catch (Exception e) { return text(502, "text/plain", "нет связи", null); }
    }

    private static WebResourceResponse text(int code, String mime, String body, String csp) {
        WebResourceResponse r = new WebResourceResponse(mime, "utf-8", new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
        r.setStatusCodeAndReasonPhrase(code, code < 400 ? "OK" : "NO");
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        if (csp != null) h.put("Content-Security-Policy", csp);
        r.setResponseHeaders(h);
        return r;
    }

    private static final String SESSION = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
        + "<body style='margin:0;background:#0b0b0a;color:#ece7da;font:15px/1.6 monospace;padding:32px'>"
        + "<p>живая сессия пока работает в браузере и в руне для windows.</p><p>в приложении для android она выключена: ей нужен webrtc, а его нельзя пустить через tor.</p>"
        + "<p><a href='/app.html' style='color:#ece7da'>← назад</a></p></body>";

    private final class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
            Uri u = req.getUrl();
            String scheme = u.getScheme() == null ? "" : u.getScheme(), host = u.getHost() == null ? "" : u.getHost();
            if (scheme.equals("https") && host.equals("runa.invalid")) {
                if (u.getPath() != null && u.getPath().startsWith("/q/")) return text(403, "text/plain", "почта — только через tor", null);
                return local(u.getPath() == null ? "/" : u.getPath());
            }
            if (scheme.equals("https") && HOSTS.contains(host) && req.getMethod().equals("GET")) return remote(u);
            if (scheme.equals("data") || scheme.equals("blob")) return null;
            return text(403, "text/plain", "руна ходит только через tor и только на свои серверы", null);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            Uri u = req.getUrl();
            return !("https".equals(u.getScheme()) && "runa.invalid".equals(u.getHost()));
        }
    }

    private final class Chrome extends android.webkit.WebChromeClient {
        @Override public void onPermissionRequest(android.webkit.PermissionRequest r) {
            Uri o = r.getOrigin();
            boolean ours = o != null && "runa.invalid".equals(o.getHost());
            boolean onlyVideo = r.getResources().length == 1 && android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r.getResources()[0]);
            if (ours && onlyVideo && host != null) host.camera(r); else r.deny();
        }

        @Override public boolean onShowFileChooser(WebView v, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (host == null) { cb.onReceiveValue(null); return true; }
            host.fileChooser(cb, p);
            return true;
        }
    }
}
