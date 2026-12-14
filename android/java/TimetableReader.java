package cn.bnbuhelper.mobile;

import android.os.Handler;
import android.os.Looper;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;

// A dedicated read shares the school's cookie jar, never its selection page or a JS bridge.
final class TimetableReader extends SchoolClient {
    private final MainActivity app;
    private final FrameLayout parent;
    private final int id;
    private final boolean catalog;
    private final Runnable release;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private WebView temporary;
    private boolean finished;

    TimetableReader(MainActivity app, FrameLayout parent, int id, boolean catalog, Runnable release) {
        super(app);
        this.app = app;
        this.parent = parent;
        this.id = id;
        this.catalog = catalog;
        this.release = release;
    }

    void start(WebView current) {
        timer.postDelayed(this::cancel, 15000);
        if (current != null) { read(current, !catalog); return; }
        temporary = new WebView(app);
        MainActivity.settings(temporary);
        temporary.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        temporary.setWebViewClient(this);
        temporary.setAlpha(0);
        parent.addView(temporary, 0, new FrameLayout.LayoutParams(-1, -1));
        temporary.loadUrl(Portal.MINE);
    }

    @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
        if (!request.isForMainFrame() || request.getUrl().toString().startsWith(Portal.MIS + "/")) return false;
        timer.post(() -> finish("{\"status\":\"login\"}"));
        return true;
    }
    @Override public void onReceivedError(WebView web, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) timer.post(this::cancel);
    }
    @Override public void onPageFinished(WebView web, String url) {
        if (!finished && url.equals(web.getUrl())) read(web, true);
    }

    private void read(WebView web, boolean retry) {
        if (finished) return;
        if (web.getUrl() == null || !web.getUrl().startsWith(Portal.MIS + "/")) {
            finish("{\"status\":\"login\"}");
            return;
        }
        web.evaluateJavascript(app.asset("timetable.js") + "(" + catalog + ")", result -> {
            if (finished) return;
            if (result == null || !result.startsWith("{")) { cancel(); return; }
            if (retry && result.contains("\"status\":\"unrecognized\"")) {
                timer.postDelayed(() -> read(web, false), 800);
            } else finish(result);
        });
    }

    void cancel() { finish("{\"status\":\"network\"}"); }
    private void finish(String result) {
        if (finished) return;
        finished = true;
        timer.removeCallbacksAndMessages(null);
        if (temporary != null) {
            parent.removeView(temporary);
            temporary.stopLoading();
            temporary.destroy();
        }
        release.run();
        app.resolve(id, result);
    }
}
