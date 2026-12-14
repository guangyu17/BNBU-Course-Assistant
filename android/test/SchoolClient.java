package cn.bnbuhelper.mobile;

import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.IOException;

// Compiled only into the separate .qa package. Every request is answered locally.
class SchoolClient extends WebViewClient {
    private final MainActivity app;
    SchoolClient(MainActivity app) {
        this.app = app;
    }
    static long serverDate() throws IOException { return System.currentTimeMillis() / 1000 * 1000; }
    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        if (!request.isForMainFrame() || !Portal.allowed(request.getUrl())) return MainActivity.denied();
        try { return new WebResourceResponse("text/html", "UTF-8", app.getAssets().open("portal.html")); }
        catch (IOException ex) { throw new IllegalStateException(ex); }
    }
}
