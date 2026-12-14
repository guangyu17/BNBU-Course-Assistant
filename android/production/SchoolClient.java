package cn.bnbuhelper.mobile;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

class SchoolClient extends WebViewClient {
    SchoolClient(MainActivity app) {}
    static long serverDate() throws IOException {
        HttpURLConnection request = (HttpURLConnection) new URL(Portal.MIS + "/favicon.ico").openConnection();
        request.setRequestMethod("HEAD");
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        request.setConnectTimeout(2000);
        request.setReadTimeout(2000);
        try {
            request.getResponseCode();
            return request.getDate();
        } finally { request.disconnect(); }
    }
    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        if (request.isForMainFrame() && !Portal.allowed(request.getUrl())) return MainActivity.denied();
        // The public registry closes some WebView TLS connections. Use Android's HTTPS
        // stack for the public notice and its static resources, never for login or MIS.
        String url = request.getUrl().toString();
        if ("GET".equals(request.getMethod()) && (Portal.NOTICE.equals(url) ||
                url.matches("https://ar[.]bnbu[.]edu[.]cn/[^?]+[.](css|js|png|jpe?g|gif|svg|woff2?)([?].*)?"))) {
            try {
                HttpURLConnection page = (HttpURLConnection) new URL(url).openConnection();
                page.setConnectTimeout(4000);
                page.setReadTimeout(6500);
                page.setInstanceFollowRedirects(false);
                if (page.getResponseCode() == 200) {
                    String mime = page.getContentType().split(";")[0];
                    return new WebResourceResponse(mime, "UTF-8", page.getInputStream());
                }
                page.disconnect();
            } catch (IOException unavailable) { return null; }
        }
        return null;
    }
}
