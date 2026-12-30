package net.lowvisibility.runa;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public final class MainActivity extends Activity implements Shell.Host, RunaApp.Watcher {
    private static final int FILES = 7, CAMERA = 8;
    private static final int BG = 0xff0b0b0a, INK = 0xffece7da, DIM = 0xff8a857a;

    private RunaApp app;
    private FrameLayout root;
    private LinearLayout status;
    private TextView line, hint;
    private EditText bridges;
    private Button retry;
    private Shell shell;
    private boolean resumed, shown;
    private ValueCallback<Uri[]> pending;
    private PermissionRequest camReq;

    static final String UPDATE = "net.lowvisibility.runa.UPDATE";
    private boolean asked, wantUpdate;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        wantUpdate = getIntent() != null && UPDATE.equals(getIntent().getAction());
        if (!BuildConfig.DEBUG) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        app = (RunaApp) getApplication();
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setFitsSystemWindows(true);
        root.addView(statusView(), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        if (app.fatal == null && !Shell.supported()) app.fatal = "обнови android system webview: в этой версии нельзя запереть сеть страницы";
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 9);
        if (app.fatal == null) startForegroundService(new Intent(this, TorService.class));
        app.watch(this);
        changed();
    }

    private TextView label(float sp, int color, boolean mono) {
        TextView t = new TextView(this);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setTypeface(mono ? Typeface.MONOSPACE : Typeface.DEFAULT);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private View statusView() {
        status = new LinearLayout(this);
        status.setOrientation(LinearLayout.VERTICAL);
        status.setGravity(Gravity.CENTER);
        int pad = (int) (28 * getResources().getDisplayMetrics().density);
        status.setPadding(pad, pad, pad, pad);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.ic_runa);
        int s = (int) (96 * getResources().getDisplayMetrics().density);
        status.addView(mark, new LinearLayout.LayoutParams(s, s));
        TextView name = label(22, INK, true);
        name.setText("runa");
        status.addView(name);
        line = label(14, INK, true);
        line.setPadding(0, pad / 2, 0, 0);
        status.addView(line);
        hint = label(13, DIM, true);
        hint.setPadding(0, pad / 3, 0, 0);
        status.addView(hint);
        bridges = new EditText(this);
        bridges.setHint("мосты tor, по одному в строке");
        bridges.setTextColor(INK);
        bridges.setHintTextColor(DIM);
        bridges.setTypeface(Typeface.MONOSPACE);
        bridges.setTextSize(12);
        bridges.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        bridges.setImeOptions(0x1000000);
        bridges.setMinLines(3);
        bridges.setVisibility(View.GONE);
        bridges.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(android.text.Editable s) { app.editing = !s.toString().trim().equals(app.custom()); }
        });
        status.addView(bridges, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        retry = new Button(this);
        retry.setText("подключиться");
        retry.setAllCaps(false);
        retry.setVisibility(View.GONE);
        retry.setOnClickListener(v -> { app.setCustom(bridges.getText().toString()); app.editing = false; app.startTor(); });
        status.addView(retry);
        return status;
    }

    private static String phase(int pct) {
        if (pct < 10) return "ищу первый узел";
        if (pct < 50) return "здороваюсь с сетью";
        if (pct < 80) return "загружаю список узлов";
        if (pct < 100) return "строю цепочку";
        return "готово";
    }

    private static String modeName(String m) {
        switch (m) {
            case "direct": return "напрямую";
            case "snowflake": case "obfs4": case "meek": return "мост " + m;
            case "fresh": return "свежие мосты";
            case "custom": return "твои мосты";
            default: return m;
        }
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (UPDATE.equals(i.getAction())) { wantUpdate = true; changed(); }
    }

    private void offerUpdate() {
        if (app.appV == null || !resumed) return;
        if (wantUpdate) { wantUpdate = false; asked = true; if (!app.installApp(this)) toastLater(); return; }
        if (asked) return;
        asked = true;
        new android.app.AlertDialog.Builder(this)
            .setTitle("runa " + app.appV + " готова")
            .setMessage("новая версия уже скачана через tor и проверена по подписи. android попросит подтвердить установку — переписка и ключи сохранятся.")
            .setPositiveButton("обновить", (d, w) -> { if (!app.installApp(this)) toastLater(); })
            .setNegativeButton("позже", null)
            .show();
    }

    private void toastLater() {
        android.widget.Toast.makeText(this, "разреши руне ставить обновления и нажми «обновить» ещё раз", android.widget.Toast.LENGTH_LONG).show();
        asked = false;
    }

    @Override public void changed() {
        if (app.fatal != null) { line.setText(app.fatal); hint.setText(""); return; }
        if (app.online) offerUpdate();
        if (app.online) { showShell(); if (app.updatedTo > 0) hint.setText("выпуск " + app.updatedTo + " скачан и проверен: откроется со следующего запуска"); return; }
        boolean failed = !app.starting && !app.failText.isEmpty();
        line.setText(failed ? "tor не подключился" : "подключаюсь к tor · " + Math.max(0, app.stPct) + "%");
        hint.setText(failed ? app.failText + "\nвпиши мосты (bridges.torproject.org) или попробуй ещё раз. сама повторю чуть позже" : app.stMode.isEmpty() ? "" : modeName(app.stMode) + " · " + phase(app.stPct));
        bridges.setVisibility(failed ? View.VISIBLE : View.GONE);
        retry.setVisibility(failed ? View.VISIBLE : View.GONE);
        if (failed && bridges.getText().length() == 0) bridges.setText(app.custom());
    }

    private void showShell() {
        if (shown) return;
        try {
            shell = app.shell(this);
            shell.host = this;
            ViewGroup old = (ViewGroup) shell.view.getParent();
            if (old != null) old.removeView(shell.view);
            root.addView(shell.view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            if (shell.view.getUrl() == null) shell.open();
            status.setVisibility(View.GONE);
            shown = true;
        } catch (Exception e) {
            app.fatal = "не открыть окно руны: " + e.getMessage();
            changed();
        }
    }

    @Override protected void onResume() { super.onResume(); resumed = true; if (app.online) offerUpdate(); }
    @Override protected void onPause() { super.onPause(); resumed = false; }

    @Override protected void onDestroy() {
        app.editing = false;
        app.unwatch(this);
        if (shell != null) {
            if (shell.host == this) shell.host = null;
            ViewGroup p = (ViewGroup) shell.view.getParent();
            if (p != null) p.removeView(shell.view);
            app.detach();
        }
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (shell == null) { moveTaskToBack(true); return; }
        shell.view.evaluateJavascript("window.runaBack && window.runaBack() ? 1 : 0", v -> {
            if ("1".equals(v)) return;
            if (shell != null && shell.view.canGoBack()) shell.view.goBack();
            else moveTaskToBack(true);
        });
    }

    @Override public void note() { if (!resumed) app.note(); }

    @Override public void saved(String name, boolean ok) {
        Toast.makeText(this, ok ? "сохранено в «загрузки»: " + name : "не сохранить файл", Toast.LENGTH_SHORT).show();
    }

    @Override public void fileChooser(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams p) {
        if (pending != null) pending.onReceiveValue(null);
        pending = cb;
        try { startActivityForResult(p.createIntent(), FILES); }
        catch (Exception e) { pending = null; cb.onReceiveValue(null); }
    }

    @Override public void camera(PermissionRequest r) {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { r.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE }); return; }
        camReq = r;
        requestPermissions(new String[] { Manifest.permission.CAMERA }, CAMERA);
    }

    @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == CAMERA && camReq != null) {
            if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) camReq.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
            else camReq.deny();
            camReq = null;
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code == FILES && pending != null) {
            pending.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            pending = null;
        }
    }
}
