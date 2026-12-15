package cn.bnbuhelper.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int PICK = 10, SAVE = 11;
    final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService clock = Executors.newSingleThreadExecutor();
    private FrameLayout content;
    private WebView ui;
    private Portal portal;
    private Vault vault;
    private ValueCallback<Uri[]> picker;
    private String exportText;
    private int exportId;
    private boolean resumed;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout frame = new FrameLayout(this);
        content = new FrameLayout(this);
        frame.addView(content);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        ui = new WebView(this);
        content.addView(ui, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        settings(ui);
        ui.getSettings().setTextZoom(100);
        ui.getSettings().setBlockNetworkLoads(true);
        ui.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        ui.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri url = req.getUrl();
                String path = url.getPath();
                if (!"https".equals(url.getScheme()) || !"appassets.androidplatform.net".equals(url.getAuthority())
                        || path == null || !path.matches("/(assets/)?[a-zA-Z0-9._-]+\\.(html|js|css|svg)")) {
                    return denied();
                }
                String mime = path.endsWith(".js") ? "application/javascript"
                        : path.endsWith(".css") ? "text/css" : path.endsWith(".svg") ? "image/svg+xml" : "text/html";
                try {
                    return new WebResourceResponse(mime, "UTF-8", getAssets().open("ui" + path));
                } catch (IOException ex) { return denied(); }
            }
        });
        ui.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsConfirm(WebView view, String url, String text, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(text)
                    .setPositiveButton("确定", (dialog, which) -> result.confirm())
                    .setNegativeButton("取消", (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel()).show();
                return true;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = result;
                Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                open.setType("*/*");
                startActivityForResult(open, PICK);
                return true;
            }
        });
        portal = new Portal(this, content);
        vault = new Vault(this);
        ui.addJavascriptInterface(new Host(), "__AndroidHost");
        ui.loadUrl(ORIGIN + "/index.html");
    }

    static void settings(WebView web) {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportMultipleWindows(false);
    }

    static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null, null);
    }

    String asset(String file) {
        try (InputStream stream = getAssets().open(file); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = stream.read(buf)) != -1) bytes.write(buf, 0, n);
            return bytes.toString("UTF-8");
        } catch (IOException ex) { throw new IllegalStateException(ex); }
    }

    private final class Host {
        @JavascriptInterface public String versions() {
            return "{\"platform\":\"android\",\"electron\":\"\",\"chromium\":\"WebView\"}";
        }
        @JavascriptInterface public void invoke(int id, String action, String json) {
            runOnUiThread(() -> dispatch(id, action, json));
        }
        @JavascriptInterface public void send(String action, String json) {
            runOnUiThread(() -> dispatch(0, action, json));
        }
    }

    private void dispatch(int id, String action, String json) {
        if (isDestroyed()) return;
        try {
            JSONObject data = "null".equals(json) ? null : new JSONObject(json);
            switch (action) {
                case "portal:bounds": portal.layout(data); return;
                case "portal:sync": portal.notifyState(); return;
                case "mis:timetable": portal.readTimetable(data.optString("source"), id); return;
                case "portal:action": portal.navigate(data.getString("action"), id); return;
                case "mis:inspect": portal.inspect(data, id); return;
                case "mis:submit": portal.submit(data, id); return;
                case "mis:cancel": portal.invalidate(); return;
                case "mis:release": portal.release(data); return;
                case "alert":
                    String kind = data.getString("kind");
                    toast("before".equals(kind) ? "快到开选时间了，请登录学校 MIS" :
                            "open".equals(kind) ? "已到开选时间" : "选课已结束");
                    ui.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY);
                    return;
                case "file:save": saveFile(data, id); return;
                case "vault:status": case "vault:save": case "vault:clear": case "vault:verify":
                    vault.handle(action, data, id, portal); return;
                case "awake": content.setKeepScreenOn(data.getBoolean("enabled")); return;
                case "clock:sync": syncClock(data.getInt("id")); return;
                case "mis:classes": portal.openCourses(); return;
                default: reject(id, "没有此操作");
            }
        } catch (JSONException ex) { reject(id, "参数格式错误"); }
    }

    private void syncClock(int id) {
        clock.execute(() -> {
            long[] samples = new long[3];
            int count = 0;
            for (int i = 0; i < samples.length; i++) {
                long start = System.currentTimeMillis();
                try {
                    long server = SchoolClient.serverDate();
                    long end = System.currentTimeMillis();
                    if (server > 0) samples[count++] = server + 500 - (start + end) / 2;
                } catch (IOException e) { break; }
            }
            Arrays.sort(samples, 0, count);
            String value = count == 0 ? "null" : Long.toString(samples[count / 2]);
            runOnUiThread(() -> javascript("window.androidClock(" + id + "," + value + ")"));
        });
    }

    private void saveFile(JSONObject data, int id) throws JSONException {
        if (exportText != null) { reject(id, "正在导出"); return; }
        String name = data.getString("name");
        exportText = data.getString("content");
        exportId = id;
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        save.setType(name.endsWith(".csv") ? "text/csv" : "application/json");
        save.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(save, SAVE);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        boolean picked = uri != null && "content".equals(uri.getScheme());
        if (request == PICK && picker != null) {
            picker.onReceiveValue(picked ? new Uri[]{uri} : null);
            picker = null;
        }
        if (request != SAVE || exportText == null) return;
        String text = exportText;
        int id = exportId;
        exportText = null;
        if (!picked) { resolve(id, "{\"ok\":false}"); return; }
        io.execute(() -> {
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException();
                out.write(text.getBytes(StandardCharsets.UTF_8));
            } catch (IOException | SecurityException ex) {
                runOnUiThread(() -> { toast("写入失败，请重新选择保存位置"); resolve(id, "{\"ok\":false}"); });
                return;
            }
            runOnUiThread(() -> { toast("已导出"); resolve(id, "{\"ok\":true}"); });
        });
    }

    private void toast(String msg) { Toast.makeText(this, msg, Toast.LENGTH_SHORT).show(); }
    private void javascript(String code) {
        if (!isDestroyed()) ui.evaluateJavascript(code, null);
    }
    void resolve(int id, String json) {
        javascript("window.__androidResolve(" + id + ",true," + JSONObject.quote(json) + ")");
    }
    void posted(String ticket) {
        javascript("window.dispatchEvent(new CustomEvent('android-posted',{detail:" + JSONObject.quote(ticket) + "}))");
    }
    private void reject(int id, String message) {
        javascript("window.__androidResolve(" + id + ",false," + JSONObject.quote(JSONObject.quote(message)) + ")");
    }
    void state(String json) {
        javascript("window.__androidEvent('portal:state'," + JSONObject.quote(json) + ")");
    }
    boolean foreground() { return resumed && !isDestroyed(); }

    @Override public void onBackPressed() {
        ui.evaluateJavascript("window.androidBack?.()", result -> {
            if (!"true".equals(result)) moveTaskToBack(true);
        });
    }
    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        ui.onResume();
        portal.resume();
    }
    @Override protected void onPause() {
        resumed = false;
        portal.pause();
        javascript("window.dispatchEvent(new Event('android-pause'))");
        ui.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        portal.dispose();
        ui.removeJavascriptInterface("__AndroidHost");
        content.removeView(ui);
        ui.destroy();
        io.shutdown();
        clock.shutdownNow();
        super.onDestroy();
    }
}
