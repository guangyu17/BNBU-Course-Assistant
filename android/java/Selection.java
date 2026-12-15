package cn.bnbuhelper.mobile;

import android.os.SystemClock;
import android.webkit.WebView;
import java.text.Normalizer;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

final class Selection {
    private final MainActivity app;
    private final Portal portal;
    private final String probe;
    private final Map<String, String> held = new HashMap<>();
    private final Map<String, String> unanswered = new HashMap<>();
    private int generation;
    private int lookup;
    private JSONObject prepared;
    private long expires;
    private String identity;
    private String misId;

    Selection(MainActivity app, Portal portal) {
        this.app = app;
        this.portal = portal;
        probe = app.asset("school.js");
    }

    void invalidate() { generation++; lookup++; prepared = null; unanswered.clear(); }

    private static String key(JSONObject course) {
        return Normalizer.normalize(course.optString("code") + "\n" + course.optString("section"),
                Normalizer.Form.NFKC).replaceAll("[\\p{Z}\\t ]", "").toUpperCase(java.util.Locale.ROOT);
    }
    void release(JSONObject course) {
        held.remove(key(course));
        String id = course.optString("misId");
        if (!id.isEmpty()) held.values().removeIf(id::equals);
    }

    // Only the bundled function and a fixed operation name reach this WebView. It has no native interface.
    private void run(WebView web, String op, JSONObject args, Consumer<JSONObject> callback) {
        String script = probe + "(" + JSONObject.quote(op) + "," + args + ")";
        web.evaluateJavascript(script, raw -> {
            JSONObject data;
            try { data = new JSONObject(raw == null ? "" : raw); }
            catch (JSONException invalidPage) { data = new JSONObject(); }
            callback.accept(data);
        });
    }

    void login(JSONObject credentials, int id) {
        WebView view = portal.active();
        if (view == null || !Portal.LOGIN.equals(view.getUrl().split("[;?#]", 2)[0])) {
            app.resolve(id, "{\"ok\":false,\"error\":\"请先在 MIS 入口打开登录表单。\"}");
            return;
        }
        run(view, "login", credentials, result -> app.resolve(id, "submitted".equals(result.optString("status"))
                ? "{\"ok\":true,\"note\":\"已在学校网页提交登录，请核对结果。\"}"
                : "{\"ok\":false,\"error\":\"未找到可用的登录表单，请在学校网页手动登录。\"}"));
    }

    void inspect(JSONObject course, int id) {
        // Locating another row supersedes the current highlight, not a POST in flight.
        prepared = null;
        int version = ++lookup;
        WebView web = portal.active();
        if (web == null) { app.resolve(id, "{\"status\":\"inactive\"}"); return; }
        Map<String, Object> params = new HashMap<>();
        String ticket = UUID.randomUUID().toString();
        params.put("ticket", ticket);
        if (course != null) {
            if ((course.optString("code").isEmpty() || course.optString("section").isEmpty())
                    && (course.optString("misId").isEmpty() || course.optString("title").isEmpty())) {
                app.resolve(id, "{\"status\":\"invalid\"}");
                return;
            }
            params.put("course", course);
        }
        JSONObject args = new JSONObject(params);
        run(web, course == null ? "read" : "locate", args, result -> {
            if (lookup != version || portal.active() != web) {
                app.resolve(id, "{\"status\":\"changed\"}");
                return;
            }
            String status = result.optString("status");
            if ("ready".equals(status) && course != null && result.optJSONObject("info") != null) {
                JSONObject info = result.optJSONObject("info");
                identity = key(info);
                misId = info.optString("misId");
                String prior = course.optString("retryOf");
                boolean allowed = prior.isEmpty()
                        ? !held.containsKey(identity) && (misId.isEmpty() || !held.containsValue(misId))
                        : identity.equals(unanswered.remove(prior)) && misId.equals(held.get(identity));
                if (!allowed) {
                    app.resolve(id, "{\"status\":\"held\"}");
                    return;
                }
                prepared = args;
                expires = SystemClock.elapsedRealtime() + 60_000;
                Map<String,Object> ready = new HashMap<>();
                ready.put("ticket", ticket);
                ready.put("status", "ready");
                ready.put("info", info);
                ready.put("native", result.optBoolean("native"));
                ready.put("canPost", result.optBoolean("canPost"));
                app.resolve(id, new JSONObject(ready).toString());
            } else if ("list".equals(status) && course == null && result.optJSONArray("rows") != null
                    && result.optJSONArray("rows").length() <= 500) {
                app.resolve(id, result.toString());
            } else {
                if (!status.matches("missing|category|ambiguous|invalid|blocked|inactive")) status = "blocked";
                app.resolve(id, "{\"status\":\"" + status + "\"}");
            }
        });
    }

    void submit(JSONObject data, int id) {
        WebView web = portal.active();
        if (web == null || prepared == null || !prepared.optString("ticket").equals(data.optString("ticket"))
                || SystemClock.elapsedRealtime() > expires) {
            app.resolve(id, "\"changed\"");
            return;
        }
        JSONObject args = prepared;
        prepared = null;
        int version = generation;
        String courseKey = identity;
        boolean retry = args.optJSONObject("course").has("retryOf");
        if (retry && !data.optBoolean("direct")) { app.resolve(id, "\"changed\""); return; }
        held.put(courseKey, misId);
        run(web, data.optBoolean("direct") ? "direct" : "submit", args, result -> {
            if (generation != version || web != portal.active()) { app.resolve(id, "\"pending\""); return; }
            String status = result.optString("status");
            if (status.matches("changed|ambiguous|blocked|invalid|inactive|missing")) {
                if (!retry) held.remove(courseKey);
                app.resolve(id, JSONObject.quote(status));
            } else if ("posting".equals(status)) {
                app.posted(args.optString("ticket"));
                check(web, args, version, id, false, 0, "pending", courseKey);
            } else if ("clicked".equals(status)) {
                check(web, args, version, id, data.optBoolean("autoConfirm"), 0, "clicked", courseKey);
            } else app.resolve(id, "\"pending\"");
        });
    }

    private void check(WebView web, JSONObject args, int version, int id, boolean confirm, int count, String last, String courseKey) {
        new android.os.Handler(app.getMainLooper()).postDelayed(() -> {
            if (generation != version || web != portal.active()) { app.resolve(id, "\"pending\""); return; }
            run(web, "outcome", args, result -> {
                if (generation != version || web != portal.active()) { app.resolve(id, "\"pending\""); return; }
                String verdict = result.optString("status");
                if ("no-receipt".equals(verdict) && !args.optJSONObject("course").has("retryOf")) {
                    unanswered.put(args.optString("ticket"), courseKey);
                    app.resolve(id, JSONObject.quote(verdict));
                } else if ("full".equals(verdict) || "chosen".equals(verdict) || "unavailable".equals(verdict)) {
                    app.resolve(id, JSONObject.quote(verdict));
                } else if ("pending".equals(verdict) || "no-receipt".equals(verdict) || count >= ("pending".equals(last) ? 58 : 10)) {
                    app.resolve(id, JSONObject.quote(last));
                } else if (confirm) {
                    run(web, "confirm", args, response -> {
                        String state = response.optString("status");
                        if ("confirmed".equals(state)) check(web, args, version, id, false, count + 1, state, courseKey);
                        else if ("waiting".equals(state)) check(web, args, version, id, true, count + 1, last, courseKey);
                        else app.resolve(id, "\"manual\"");
                    });
                } else check(web, args, version, id, false, count + 1, last, courseKey);
            });
        }, 140);
    }
}
