package net.lowvisibility.runa;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONArray;
import org.json.JSONObject;

public final class RunaApp extends Application {
    interface Watcher { void changed(); }

    static final String CH_BG = "bg", CH_MSG = "msg", CH_APP = "app";
    private static final long DAY = 24 * 3600_000L, SIX_H = 6 * 3600_000L;
    private static final String MOAT = "https://bridges.torproject.org/moat/circumvention/settings";

    Tor tor;
    Release.Keys keys;
    volatile Release release;
    volatile String fatal;
    volatile boolean online, starting;
    volatile String stMode = "", stText = "", failText = "";
    volatile int stPct;
    volatile int updatedTo;
    volatile String appV;
    volatile File appApk;
    Shell shell;
    MutableContextWrapper shellCtx;
    private final List<Watcher> watchers = new CopyOnWriteArrayList<>();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private String onion;
    private volatile boolean wasOnline;
    private final Runnable upkeepRun = this::upkeep, restart = this::again;
    private int fails;
    private volatile int misses;
    volatile boolean editing;                                   // человек вписывает мосты: не выдёргиваем поле у него из-под рук

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("runa", MODE_PRIVATE);
        tor = new Tor(this);
        tor.onLost = () -> { online = false; stPct = 0; changed(); startTor(); };
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel bg = new NotificationChannel(CH_BG, "работа в фоне", NotificationManager.IMPORTANCE_MIN);
        bg.setShowBadge(false);
        nm.createNotificationChannel(bg);
        NotificationChannel msg = new NotificationChannel(CH_MSG, "новые сообщения", NotificationManager.IMPORTANCE_HIGH);
        msg.setLockscreenVisibility(android.app.Notification.VISIBILITY_SECRET);
        nm.createNotificationChannel(msg);
        nm.createNotificationChannel(new NotificationChannel(CH_APP, "новая версия", NotificationManager.IMPORTANCE_DEFAULT));
        try {
            keys = Release.keys(Release.readAsset(getAssets(), "web/sw.js"));
            release = Release.current(getAssets(), getFilesDir(), keys);
        } catch (Exception e) { fatal = "выпуск руны не прошёл проверку подписи: " + e.getMessage(); }
    }

    void watch(Watcher w) { watchers.add(w); }
    void unwatch(Watcher w) { watchers.remove(w); }
    private void changed() { ui.post(() -> { for (Watcher w : watchers) w.changed(); }); }

    synchronized String onion() {
        if (onion != null) return onion;
        try {
            JSONObject c = new JSONObject(new String(release.read(getAssets(), "turn-config.json"), StandardCharsets.UTF_8));
            String o = c.optString("onion", "");
            if (o.matches("http://[a-z2-7]{56}\\.onion")) onion = o;
        } catch (Exception ignored) { }
        return onion;
    }

    Shell shell(Context activity) throws Exception {
        if (shell == null) {
            shellCtx = new MutableContextWrapper(activity);
            shell = new Shell(this, shellCtx);
        } else shellCtx.setBaseContext(activity);
        return shell;
    }

    void detach() { if (shellCtx != null) shellCtx.setBaseContext(this); }

    List<String> fresh() {
        List<String> out = new ArrayList<>();
        JSONArray a = parse(prefs.getString("fresh", "{}")).optJSONArray("list");
        if (a != null) for (int i = 0; i < a.length(); i++) out.add(a.optString(i));
        return Tor.parseBridges(String.join("\n", out));
    }

    String custom() { return prefs.getString("custom", ""); }

    void setCustom(String text) { prefs.edit().putString("custom", text == null ? "" : text.trim()).apply(); }

    private static JSONObject parse(String s) { try { return new JSONObject(s); } catch (Exception e) { return new JSONObject(); } }

    private void again() {
        if (editing || !Tor.hasNetwork()) ui.postDelayed(restart, 20_000);
        else startTor();
    }

    synchronized void startTor() {
        if (starting || online || fatal != null) return;
        starting = true;
        failText = "";
        changed();
        new Thread(() -> {
            try {
                String mode = tor.start(prefs.getString("last", null), fresh(), Tor.parseBridges(custom()), (m, pct, text, failed) -> {
                    stMode = m; stPct = pct; stText = text; changed();
                });
                prefs.edit().putString("last", mode).apply();
                online = wasOnline = true;
                if (!tor.ready()) online = false;
                ui.removeCallbacks(upkeepRun);
                ui.postDelayed(upkeepRun, 20_000);
            } catch (Exception e) {
                failText = e.getMessage() == null ? "tor не запустился" : e.getMessage();
            } finally {
                starting = false;
                changed();
                ui.removeCallbacks(restart);
                if (online) fails = 0; else ui.postDelayed(restart, Tor.pause(wasOnline, fails++));
            }
        }, "tor-start").start();
    }

    private final java.util.concurrent.atomic.AtomicBoolean upkeeping = new java.util.concurrent.atomic.AtomicBoolean();

    private void upkeep() {
        if (!online || !upkeeping.compareAndSet(false, true)) return;   // tor мог переподключиться: второй проход писал бы в те же файлы
        new Thread(() -> {
            boolean fine = false;
            try {
                refreshBridges();
                fine = checkUpdate() & checkApp();
            } finally { upkeeping.set(false); }
            ui.removeCallbacks(upkeepRun);
            misses = fine ? 0 : misses + 1;
            ui.postDelayed(upkeepRun, fine ? SIX_H : Tor.pause(false, misses - 1));     // не вышло — скачанное цело, продолжим скоро
        }, "upkeep").start();
    }

    private void refreshBridges() {
        JSONObject f = parse(prefs.getString("fresh", "{}"));
        if (System.currentTimeMillis() - f.optLong("at", 0) < DAY && f.optJSONArray("list") != null && f.optJSONArray("list").length() > 0) return;
        try {
            Map<String, String> h = new LinkedHashMap<>();
            h.put("Content-Type", "application/vnd.api+json");
            byte[] body = "{\"country\":\"ru\",\"transports\":[\"webtunnel\",\"obfs4\"]}".getBytes(StandardCharsets.UTF_8);
            Uri u = Uri.parse(MOAT);
            OnionHttp.Res r = OnionHttp.request(tor.port, "moat", u.getHost(), 443, true, "POST", u.getPath(), h, body, 60000, OnionHttp.MAX_MAIL);
            if (r.status != 200) return;
            JSONArray settings = new JSONObject(new String(r.body, StandardCharsets.UTF_8)).optJSONArray("settings");
            List<String> got = new ArrayList<>();
            if (settings != null) for (int i = 0; i < settings.length(); i++) {
                JSONObject b = settings.optJSONObject(i) == null ? null : settings.optJSONObject(i).optJSONObject("bridges");
                JSONArray s = b == null ? null : b.optJSONArray("bridge_strings");
                if (s != null) for (int k = 0; k < s.length(); k++) got.add(s.optString(k));
            }
            List<String> fresh = Tor.parseBridges(String.join("\n", got));
            fresh.sort((a, b) -> (a.startsWith("webtunnel") ? 0 : 1) - (b.startsWith("webtunnel") ? 0 : 1));
            if (fresh.isEmpty()) return;
            LinkedHashSet<String> all = new LinkedHashSet<>(fresh);
            all.addAll(fresh());
            List<String> keep = new ArrayList<>(all).subList(0, Math.min(8, all.size()));
            prefs.edit().putString("fresh", new JSONObject().put("at", System.currentTimeMillis()).put("list", new JSONArray(keep)).toString()).apply();
        } catch (Exception ignored) { }
    }

    private boolean checkUpdate() {
        String o = onion();
        if (o == null || release == null) return true;
        try {
            Uri on = Uri.parse(o);
            Release.Getter site = url -> {
                Uri u = Uri.parse(url);
                OnionHttp.Res r = OnionHttp.request(tor.port, "update", on.getHost(), 80, false, "GET", u.getEncodedPath(), new LinkedHashMap<>(), null, 90000, OnionHttp.MAX_MAIL);
                if (r.status != 200) throw new java.io.IOException(url + " " + r.status);
                return r.body;
            };
            Release.Getter journal = url -> {
                Uri u = Uri.parse(url);
                if (!"https".equals(u.getScheme()) || !Arrays.asList("lowvisibility.net", "api.lowvisibility.net").contains(u.getHost())) throw new java.io.IOException("журнал не там");
                OnionHttp.Res r = OnionHttp.request(tor.port, "journal", u.getHost(), 443, true, "GET", u.getEncodedPath(), new LinkedHashMap<>(), null, 90000, OnionHttp.MAX_MAIL);
                if (r.status != 200) throw new java.io.IOException("журнал " + r.status);
                return r.body;
            };
            int v = Release.check(site, journal, o, getFilesDir(), keys, release);
            if (v > 0) { prefs.edit().remove("aheadSince").apply(); updatedTo = v; changed(); }
            else if (!release.journal.isEmpty()) {
                int top = Release.top(new String(journal.get(release.journal), StandardCharsets.UTF_8));
                long since = prefs.getLong("aheadSince", 0), now = System.currentTimeMillis();
                if (top <= release.v) prefs.edit().remove("aheadSince").apply();
                else if (since == 0) prefs.edit().putLong("aheadSince", now).apply();
                if (Release.withheld(top, release.v, since, now) && prefs.getInt("aheadTold", 0) != top) { prefs.edit().putInt("aheadTold", top).apply(); warnWithheld(top); }
            }
            return true;
        } catch (Exception | OutOfMemoryError e) { return false; }
    }

    // Новое приложение: описание подписано ключами выпусков, apk качается через tor и сверяется по sha256.
    // Ставит его системный установщик android: одно нажатие «установить» обязательно.
    private boolean checkApp() {
        try {
            String have = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            File dir = new File(getCacheDir(), "update");
            Release.sweep(dir, have);
            OnionHttp.Res r = OnionHttp.request(tor.port, "app", "api.lowvisibility.net", 443, true, "GET", "/dl/latest-android.sig.json", new LinkedHashMap<>(), null, 90000, OnionHttp.MAX_MAIL);
            if (r.status != 200) return false;
            JSONObject d = Release.signed(keys, new String(r.body, StandardCharsets.UTF_8));
            String v = d.optString("version", "");
            if (d.has("kind") && !"android".equals(d.optString("kind"))) return true;
            if (!v.matches("\\d{1,4}(\\.\\d{1,4}){1,3}") || !Release.newer(v, have)) { checkHeld(have); return true; }
            String file = d.optString("file", ""), sha = d.optString("sha256", "");
            long size = d.optLong("size", 0);
            if (!file.matches("runa-android-\\d{1,4}(\\.\\d{1,4}){1,3}\\.apk") || !sha.matches("[0-9a-f]{64}") || size <= 0 || size > (90L << 20)) return true;
            File apk = new File(dir, file);
            if (!(apk.length() == size && sha.equals(Release.sha256Hex(java.nio.file.Files.readAllBytes(apk.toPath()))))) {
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) if (!f.getName().equals(file + ".part")) f.delete();
                Release.pull((from, to) -> {
                    Map<String, String> h = new LinkedHashMap<>();
                    h.put("Range", "bytes=" + from + "-" + (to - 1));
                    OnionHttp.Res a = OnionHttp.request(tor.port, "app", "api.lowvisibility.net", 443, true, "GET", "/dl/" + file, h, null, 60000, OnionHttp.MAX_MAIL);
                    if (a.status != 206) throw new java.io.IOException(file + " " + a.status);
                    return a.body;
                }, size, sha, apk, 5000);
            }
            appApk = apk; appV = v;
            changed();
            if (v.equals(prefs.getString("told", ""))) return true;
            prefs.edit().putString("told", v).apply();
            Intent go = new Intent(this, MainActivity.class).setAction(MainActivity.UPDATE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(this, 3, go, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            android.app.Notification n = new android.app.Notification.Builder(this, CH_APP)
                .setSmallIcon(R.drawable.ic_note).setContentTitle("runa " + v + " готова")
                .setContentText("нажми, чтобы обновить — переписка сохранится")
                .setStyle(new android.app.Notification.BigTextStyle().bigText("новая версия runa для android " + v + " уже скачана через tor и проверена по подписи. нажми, чтобы обновить — переписка сохранится."))
                .setContentIntent(pi).setAutoCancel(true).build();
            getSystemService(NotificationManager.class).notify(3, n);
            return true;
        } catch (Exception | OutOfMemoryError e) { return false; }
    }

    private void checkHeld(String have) throws Exception {
        String v = release != null && release.has("apps.json") ? Release.listedApp(new String(release.read(getAssets(), "apps.json"), StandardCharsets.UTF_8), have) : "", was = prefs.getString("heldApp", "");
        long now = System.currentTimeMillis();
        if (v.isEmpty()) { prefs.edit().remove("heldApp").remove("heldSince").apply(); return; }
        if (!v.equals(was)) { prefs.edit().putString("heldApp", v).putLong("heldSince", now).apply(); return; }
        if (!Release.appHeld(v, was, prefs.getLong("heldSince", 0), now) || v.equals(prefs.getString("heldTold", ""))) return;
        prefs.edit().putString("heldTold", v).apply();
        warn("второй сервер не отдаёт runa " + v, "в подписанном выпуске новая программа есть, а сервер с установщиками уже несколько часов её не показывает. это сбой или попытка удержать тебя на старой версии. попробуй скачать apk с главной страницы и сверь sha256.");
    }

    private void warnWithheld(int top) {
        warn("сервер не отдаёт выпуск " + top, "в журнале на втором сервере выпуск " + top + " есть уже несколько часов, а почта его не показывает. это сбой или попытка удержать тебя на старой версии. спроси автора по другому каналу.");
    }

    private void warn(String title, String text) {
        android.app.Notification n = new android.app.Notification.Builder(this, CH_APP).setSmallIcon(R.drawable.ic_note).setContentTitle(title)
            .setContentText(text).setStyle(new android.app.Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build();
        try { getSystemService(NotificationManager.class).notify(4, n); } catch (SecurityException ignored) { }
    }

    // После «стереть всё» новый профиль не должен прийти на почту по соединениям и цепочкам прежнего: Tor начинает с чистого листа
    void newTrack() {
        tor.stop();
        online = false;
        stPct = 0;
        changed();
        startTor();
    }

    boolean installApp(android.app.Activity a) {
        File apk = appApk;
        if (apk == null || !apk.isFile()) return false;
        if (!getPackageManager().canRequestPackageInstalls()) {
            a.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.parse("package:" + getPackageName())));
            return false;
        }
        try {
            android.content.pm.PackageInstaller pi = getPackageManager().getPackageInstaller();
            android.content.pm.PackageInstaller.SessionParams p = new android.content.pm.PackageInstaller.SessionParams(android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(getPackageName());
            p.setSize(apk.length());
            int id = pi.createSession(p);
            try (android.content.pm.PackageInstaller.Session s = pi.openSession(id)) {
                try (java.io.InputStream in = new java.io.FileInputStream(apk); java.io.OutputStream o = s.openWrite("base.apk", 0, apk.length())) {
                    byte[] buf = new byte[1 << 16];
                    for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
                    s.fsync(o);
                }
                Intent cb = new Intent(this, UpdateReceiver.class).setPackage(getPackageName());
                s.commit(PendingIntent.getBroadcast(this, id, cb, (android.os.Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0) | PendingIntent.FLAG_UPDATE_CURRENT).getIntentSender());
            }
            return true;
        } catch (Exception e) { return false; }
    }

    void note() {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        android.app.Notification n = new android.app.Notification.Builder(this, CH_MSG)
            .setSmallIcon(R.drawable.ic_note).setContentTitle("runa").setContentText("новое сообщение")
            .setVisibility(android.app.Notification.VISIBILITY_SECRET).setAutoCancel(true).setContentIntent(pi).build();
        try { getSystemService(NotificationManager.class).notify(2, n); } catch (SecurityException ignored) { }
    }

    void quit() {
        tor.stop();
        System.exit(0);
    }
}
