package cn.bnbuhelper.mobile;

import android.graphics.Bitmap;
import android.net.Uri;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewDatabase;
import android.widget.FrameLayout;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

final class Portal {
    static final String MIS = "https://mis.bnbu.edu.cn";
    static final String LOGIN = MIS + "/mis/login.jsp";
    static final String ELECTIVE = MIS + "/mis/student/es/elective.do";
    static final String MINE = MIS + "/mis/student/tts/timetable.do";
    static final String NOTICE = "https://ar.bnbu.edu.cn/current_students/course_registration/Course_Selection.htm";
    private final MainActivity app;
    private final FrameLayout parent;
    private final Selection selection;
    private final Map<String, String> home = new HashMap<>();
    private final Map<String, Page> pages = new HashMap<>();
    private final Set<String> origins = new HashSet<>();
    private String site = "mis";
    private FrameLayout.LayoutParams box;
    private boolean clearing;
    private TimetableReader timetable;

    Portal(MainActivity app, FrameLayout root) {
        this.app = app;
        this.parent = root;
        home.put("mis", LOGIN);
        home.put("mine", MINE);
        home.put("notice", NOTICE);
        home.put("timetable", "https://ecm.bnbu.edu.cn/index.html");
        selection = new Selection(app, this);
    }

    static boolean allowed(Uri url) {
        String host = url.getHost();
        if (!"https".equals(url.getScheme()) || host == null || url.getUserInfo() != null
                || !(host.equals(url.getEncodedAuthority()) || (host + ":443").equals(url.getEncodedAuthority()))
                || !host.matches("[a-zA-Z0-9.-]+")) return false;
        return host.equals("bnbu.edu.cn") || host.endsWith(".bnbu.edu.cn")
                || host.equals("uic.edu.cn") || host.endsWith(".uic.edu.cn")
                || host.equals("open.weixin.qq.com") || host.equals("open.work.weixin.qq.com")
                || host.equals("login.work.weixin.qq.com");
    }

    private final class Page extends SchoolClient {
        final WebView web;
        String error = "";
        boolean loading = true;
        Page(String name) {
            super(app);
            web = new WebView(app);
            MainActivity.settings(web);
            web.setVisibility(View.GONE);
            WebSettings settings = web.getSettings();
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            web.setWebViewClient(this);
            web.setWebChromeClient(new WebChromeClient());
            web.setDownloadListener((url, userAgent, disposition, type, length) -> {
                error = "此处只浏览学校网页，附件请在系统浏览器下载。";
                update();
            });
            parent.addView(web);
            pages.put(name, this);
            load(home.get(name));
        }
        void load(String url) {
            loading = true;
            error = "";
            web.loadUrl(url);
        }
        void update() {
            if (this == pages.get(site)) notifyState();
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (allowed(uri)) return false;
            if (request.isForMainFrame()) {
                // The timetable still links to the school's SSO using an HTTP address.
                if ("http".equals(uri.getScheme()) && "GET".equals(request.getMethod())
                        && ("sso.bnbu.edu.cn".equals(uri.getEncodedAuthority()) ||
                            "ecm.bnbu.edu.cn".equals(uri.getEncodedAuthority()))) {
                    load(uri.buildUpon().scheme("https").build().toString());
                    return true;
                }
                String address = uri.getHost() == null ? uri.getScheme() + ":" :
                    uri.getScheme() + "://" + uri.getHost() + (uri.getPort() < 0 ? "" : ":" + uri.getPort());
                error = "已拦截不受支持的跳转：" + address + "。请返回原页。";
                update();
            }
            return true;
        }
        @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
            if (this == pages.get(site)) invalidate();
            Uri uri = Uri.parse(url);
            if (!allowed(uri)) {
                view.stopLoading();
                error = "已拦截非学校页面。";
                loading = false;
            } else {
                origins.add("https://" + uri.getHost());
                error = "";
                loading = true;
            }
            update();
        }
        @Override public void onPageFinished(WebView view, String url) {
            if (!url.equals(view.getUrl())) return;
            if (LOGIN.equals(url.split("[;?#]", 2)[0])) {
                // Older MIS login pages have a fixed-width form and no mobile viewport.
                view.evaluateJavascript("(()=>{const form=document.querySelector('#login');" +
                    "if(!form||document.querySelector('meta[name=viewport]'))return;" +
                    "const m=document.createElement('meta');m.name='viewport';" +
                    "m.content='width='+Math.max(520,form.offsetWidth+20)+',user-scalable=yes';" +
                    "document.head.append(m)})()", null);
            }
            loading = false;
            update();
        }
        @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
            if (this == pages.get(site)) invalidate();
            update();
        }
        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError reason) {
            if (!request.isForMainFrame()) return;
            error = "加载失败，请检查校园网后刷新。";
            loading = false;
            update();
        }
        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (!request.isForMainFrame()) return;
            error = "学校页面返回 " + response.getStatusCode() + "，请稍后刷新。";
            loading = false;
            update();
        }
    }

    void notifyState() {
        Page page = pages.get(site);
        String url = page == null ? null : page.web.getUrl();
        Uri actual = Uri.parse(url == null ? home.get(site) : url);
        Map<String,Object> state = new HashMap<>();
        state.put("host", allowed(actual) ? actual.getHost() : "");
        state.put("site", site);
        state.put("loginPage", url != null && LOGIN.equals(url.split("[;?#]", 2)[0]));
        state.put("electivePage", url != null && ELECTIVE.equals(url.split("[;?#]", 2)[0]));
        state.put("back", page != null && page.web.canGoBack());
        state.put("forward", page != null && page.web.canGoForward());
        state.put("loading", page == null || page.loading);
        state.put("error", page == null ? "" : page.error);
        app.state(new JSONObject(state).toString());
    }

    void layout(JSONObject data) throws JSONException {
        if (data == null) {
            invalidate();
            box = null;
        } else {
            float scale = parent.getResources().getDisplayMetrics().density;
            int x = Math.round(data.getInt("x") * scale);
            int y = Math.round(data.getInt("y") * scale);
            int w = Math.round(data.getInt("width") * scale);
            int h = Math.round(data.getInt("height") * scale);
            box = new FrameLayout.LayoutParams(w, h);
            box.leftMargin = x;
            box.topMargin = y;
        }
        position();
    }

    private void position() {
        for (Map.Entry<String, Page> entry : pages.entrySet()) {
            WebView view = entry.getValue().web;
            boolean show = entry.getKey().equals(site) && box != null && box.width > 0 && box.height > 0;
            if (show) view.setLayoutParams(box);
            view.setVisibility(show ? View.VISIBLE : View.GONE);
        }
    }

    void navigate(String action, int id) {
        invalidate();
        if (clearing) { app.resolve(id, "null"); return; }
        if ("clear".equals(action)) {
            clearing = true;
            dispose();
            for (String origin : origins) WebStorage.getInstance().deleteOrigin(origin);
            origins.clear();
            WebViewDatabase.getInstance(app).clearHttpAuthUsernamePassword();
            CookieManager.getInstance().removeAllCookies(removed -> {
                if (app.isDestroyed()) return;
                clearing = false;
                site = "mis";
                navigate(site, id);
            });
            return;
        }
        if (home.containsKey(action)) site = action;
        if (box != null) {
            Page page = pages.get(site);
            if (page == null) page = new Page(site);
            WebView web = page.web;
            switch (action) {
                case "back": if (web.canGoBack()) web.goBack(); break;
                case "forward": if (web.canGoForward()) web.goForward(); break;
                case "home": page.load(home.get(site)); break;
                case "reload":
                    if (web.getUrl() == null || !allowed(Uri.parse(web.getUrl()))) page.load(home.get(site));
                    else { page.error = ""; page.loading = true; web.reload(); }
                    break;
            }
            position();
        }
        notifyState();
        app.resolve(id, "null");
    }

    WebView active() {
        Page page = pages.get("mis");
        if (!app.foreground() || clearing || !"mis".equals(site) || page == null || page.loading
                || !page.error.isEmpty() || !page.web.isShown() || page.web.getUrl() == null) return null;
        Uri uri = Uri.parse(page.web.getUrl());
        return allowed(uri) && "mis.bnbu.edu.cn".equals(uri.getHost()) ? page.web : null;
    }
    void readTimetable(String source, int id) {
        if (clearing || timetable != null) { app.resolve(id, "{\"status\":\"busy\"}"); return; }
        boolean catalog = "catalog".equals(source);
        WebView web = catalog ? active() : null;
        if (catalog && web == null) { app.resolve(id, "{\"status\":\"unrecognized\"}"); return; }
        if ("visible".equals(source) && "mine".equals(site)) web = pages.get(site).web;
        timetable = new TimetableReader(app, parent, id, catalog, () -> timetable = null);
        timetable.start(web);
    }
    void openCourses() {
        if (active() != null) {
            pages.get(site).load(ELECTIVE);
            notifyState();
        }
    }
    void inspect(JSONObject course, int id) { selection.inspect(course, id); }
    void submit(JSONObject data, int id) { selection.submit(data, id); }
    void release(JSONObject data) { selection.release(data); }
    void invalidate() { selection.invalidate(); }
    void login(JSONObject credentials, int id) { selection.login(credentials, id); }

    void pause() {
        invalidate();
        for (Page page : pages.values()) page.web.onPause();
    }
    void resume() {
        for (Page page : pages.values()) page.web.onResume();
    }
    void dispose() {
        if (timetable != null) timetable.cancel();
        invalidate();
        for (Page page : pages.values()) {
            parent.removeView(page.web);
            page.web.stopLoading();
            page.web.destroy();
        }
        pages.clear();
    }
}
