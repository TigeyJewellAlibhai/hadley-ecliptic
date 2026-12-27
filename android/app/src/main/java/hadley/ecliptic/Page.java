package hadley.ecliptic;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/** The web page with the whole app in it, and what it asks of Android. app/android/native.js is the other side. */
@SuppressLint({"StaticFieldLeak", "MissingPermission"}) // the page only ever holds the window that shows it, and permissions are asked for first
final class Page {
    static final String HOST = "appassets.androidplatform.net"; // a name that Android keeps for this. Nothing goes over the network
    private static final int OLDEST = 105; // the first version of the WebView that lays the pages out correctly
    static final String TAG = "HadleyEcliptic";
    private static Page it;
    static Page get(MainActivity a, boolean demo) { if (it == null) it = new Page(a, demo); return it; }
    static Page now() { return it; }

    /** Something went wrong in a way that the page may want to tell apart by its code. */
    static final class Trouble extends Exception { final String code; Trouble(String text, String code) { super(text); this.code = code; } }
    interface Answer { void give(Object value, Exception error); }

    final Context app;
    final WebView web;
    final Handler ui = new Handler(Looper.getMainLooper());
    final ExecutorService work = Executors.newCachedThreadPool();
    final Files files;
    final Net net;
    final Ble ble;
    final Sky sky;
    MainActivity window;
    volatile boolean away = true;
    private final MutableContextWrapper around;
    private boolean night, awake, asked;

    @SuppressLint("SetJavaScriptEnabled")
    private Page(MainActivity a, boolean demo) {
        app = a.getApplicationContext();
        around = new MutableContextWrapper(a);
        files = new Files(app); net = new Net(this); ble = new Ble(this); sky = new Sky(app);
        web = new WebView(around) {
            // While the mount or the camera is connected, the page has to go on as if it could be seen. Otherwise Android slows its clocks down.
            @Override protected void onWindowVisibilityChanged(int v) { super.onWindowVisibilityChanged(KeepService.wanted ? View.VISIBLE : v); }
        };
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.setBackgroundColor(app.getColor(R.color.ground));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setTextZoom(100); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setSupportZoom(false); s.setGeolocationEnabled(false);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if ("https".equals(r.getUrl().getScheme()) && !HOST.equals(r.getUrl().getHost())) try { app.startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (RuntimeException e) { Log.w(TAG, "no browser"); }
                return true;
            }
            // Without the page nobody watches over the telescope, so it stops at once.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                Log.e(TAG, "the page's process ended"); ble.stopMount(); sky.on(false); net.closeAll(); KeepService.set(app, false, false, ""); if (it == Page.this) it = null;
                KeepService.alert(app, "The app had to start again", "The mount was told to stop. Connect to it again.");
                if (window != null) window.restart();
                v.destroy(); return true;
            }
        });
        String version = String.valueOf(WebSettings.getDefaultUserAgent(app)).replaceAll("(?s).*Chrome/(\\d+).*", "$1");
        boolean old = version.matches("\\d{1,4}") && Integer.parseInt(version) < OLDEST && !(BuildConfig.DEBUG && demo);
        web.loadUrl("https://" + HOST + (old ? "/old.html" : "/index.html") + (demo ? "#demo" : ""));
    }

    void attach(MainActivity a) { window = a; around.setBaseContext(a); a.night(night); a.awake(awake); }
    void detach(Activity a) { if (window == a) { window = null; around.setBaseContext(app); } }
    void setAway(boolean yes) { away = yes; event("away", yes); }

    // ---- files that ship with the app
    private WebResourceResponse serve(Uri u) {
        String p = u.getPath();
        if (!HOST.equals(u.getHost()) || p == null || p.contains("..")) return new WebResourceResponse("text/plain", "utf-8", 403, "No", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        try { return new WebResourceResponse(kind(p), "utf-8", 200, "OK", Collections.singletonMap("Cache-Control", "no-store"), app.getAssets().open("www" + p)); }
        catch (IOException e) { return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0])); }
    }
    private static String kind(String p) {
        switch (p.substring(p.lastIndexOf('.') + 1)) { case "html": return "text/html"; case "js": return "text/javascript"; case "css": return "text/css"; case "svg": return "image/svg+xml"; case "webp": return "image/webp"; case "jpg": return "image/jpeg"; default: return "application/octet-stream"; }
    }

    // ---- news for the page
    void event(String name, Object... data) { event(null, name, data); }
    void event(ValueCallback<String> seen, String name, Object... data) {
        StringBuilder b = new StringBuilder("window.__event&&__event(").append(JSONObject.quote(name));
        for (Object d : data) b.append(',').append(json(d));
        run(b.append(")").toString(), seen);
    }
    private void run(String js, ValueCallback<String> seen) { ui.post(() -> { if (it == this) web.evaluateJavascript(js, seen); else if (seen != null) seen.onReceiveValue(null); }); }
    private static String json(Object v) { return v == null ? "null" : v instanceof String ? JSONObject.quote((String) v) : v.toString(); }
    private static String reply(Object value, Exception e) {
        if (e == null) return "{\"value\":" + json(value) + "}";
        return "{\"error\":" + JSONObject.quote(e.getMessage() == null ? e.toString() : e.getMessage()) + (e instanceof Trouble && ((Trouble) e).code != null ? ",\"code\":" + JSONObject.quote(((Trouble) e).code) : "") + "}";
    }

    // ---- what the page can call
    private final class Bridge {
        @JavascriptInterface public String attitude() { return sky.attitude(); }
        @JavascriptInterface public String call(String name, String args) { try { return reply(answer(name, new JSONArray(args)), null); } catch (Exception e) { return reply(null, e); } }
        @JavascriptInterface public void ask(int id, String name, String args) {
            Answer back = (v, e) -> run("__answer(" + id + "," + reply(v, e) + ")", null);
            work.execute(() -> { try { later(name, new JSONArray(args), back); } catch (Exception e) { back.give(null, e); } });
        }
    }

    static byte[] bytes(String s) { return Base64.decode(s, Base64.DEFAULT); }
    static String text(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }
    static String text(byte[] b, int size) { return Base64.encodeToString(b, 0, size, Base64.NO_WRAP); }

    /** Answered at once. */
    private Object answer(String name, JSONArray a) throws Exception {
        switch (name) {
            case "paths": return new JSONObject().put("userData", files.own.getPath()).put("pictures", files.pictures.getPath());
            case "fsRead": return text(files.read(a.getString(0), a.getLong(1), a.getInt(2)));
            case "fsWrite": files.write(a.getString(0), bytes(a.getString(1)), a.getBoolean(2)); return null;
            case "fsExists": return files.exists(a.getString(0));
            case "fsMkdir": files.mkdir(a.getString(0)); return null;
            case "fsRename": files.rename(a.getString(0), a.getString(1)); return null;
            case "fsCopy": files.write(a.getString(1), files.read(a.getString(0), 0, -1), false); return null;
            case "fsRemove": files.remove(a.getString(0)); return null;
            case "fsStat": return files.stat(a.getString(0));
            case "fsList": return files.list(a.getString(0));
            case "hash": return text(MessageDigest.getInstance("md5".equals(a.getString(0)) ? "MD5" : "SHA-256").digest(bytes(a.getString(1))));
            case "addresses": return Net.addresses();
            case "tcpOpen": net.tcpOpen(a.getInt(0), a.getString(1), a.getInt(2)); return null;
            case "tcpWrite": net.tcpWrite(a.getInt(0), bytes(a.getString(1))); return null;
            case "tcpClose": net.tcpClose(a.getInt(0)); return null;
            case "udpOpen": net.udpOpen(a.getInt(0), a.getInt(1)); return null;
            case "udpVia": net.udpVia(a.getInt(0), a.getString(1)); return null;
            case "udpJoin": net.udpJoin(a.getInt(0), a.getString(1), a.getString(2)); return null;
            case "udpSend": net.udpSend(a.getInt(0), bytes(a.getString(1)), a.getInt(2), a.getString(3)); return null;
            case "udpClose": net.udpClose(a.getInt(0)); return null;
            // These undo something, or replace what was said before, so the order counts.
            case "bleStop": ble.stopScan(); return null;
            case "bleClose": ble.close(); return null;
            case "wifiOff": net.wifiOff(); return null;
            case "keep": keep(a.getBoolean(0), a.getBoolean(1), a.getString(2)); return null;
            case "sense": return sky.on(a.getBoolean(0));
            case "night": { boolean on = a.getBoolean(0); ui.post(() -> { night = on; if (window != null) window.night(on); }); return null; }
            case "awake": { boolean on = a.getBoolean(0); ui.post(() -> { awake = on; if (window != null) window.awake(on); }); return null; }
            default: throw new Exception("Unknown: " + name);
        }
    }

    /** Answered when it is done. Runs on a thread of its own. */
    private void later(String name, JSONArray a, Answer back) throws Exception {
        switch (name) {
            case "fsAppend": files.write(a.getString(0), bytes(a.getString(1)), a.getBoolean(2)); back.give(null, null); return;
            case "http": back.give(http(a.getString(0), a.getString(1)), null); return;
            case "wifiOn": net.wifiOn(); back.give(null, null); return;
            case "bleScan": ready(back, () -> ble.scan(back)); return;
            case "bleConnect": { String id = a.getString(0); ready(back, () -> ble.connect(id, back)); return; }
            case "bleWrite": ble.write(bytes(a.getString(0)), back); return;
            case "bleFast": ble.fast(); back.give(null, null); return;
            case "locate": permit(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, "The app is not allowed to see your location", back, () -> Place.find(app, back)); return;
            case "alert": KeepService.alert(app, a.getString(0), a.getString(1)); back.give(null, null); return;
            case "settings": settings(a.getString(0)); back.give(null, null); return;
            case "openFile": openFile(a.getString(0), back); return;
            case "saveText": saveText(a.getString(0), a.getString(1), back); return;
            case "share": share(a.getJSONArray(0), back); return;
            case "leave": ui.post(() -> { if (window != null) window.moveTaskToBack(true); }); back.give(null, null); return;
            case "closed": ui.post(this::end); back.give(null, null); return;
            default: throw new Exception("Unknown: " + name);
        }
    }

    private void permit(String[] names, String no, Answer back, Runnable then) {
        ui.post(() -> { if (window == null) back.give(null, new Exception("Open the app first")); else window.permit(names, yes -> { if (yes) then.run(); else back.give(null, new Exception(no)); }); });
    }
    /** Bluetooth is there, allowed and on. Reconnecting while the window is away works too, as long as it was allowed before. */
    private void ready(Answer back, Runnable then) {
        BluetoothAdapter radio = ble.radio();
        if (radio == null) { back.give(null, new Exception("This phone has no Bluetooth that the app can use")); return; }
        String[] names = Build.VERSION.SDK_INT >= 31 ? new String[] {Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT} : new String[] {Manifest.permission.ACCESS_FINE_LOCATION};
        boolean all = true; for (String n : names) all &= app.checkSelfPermission(n) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        Runnable on = () -> {
            if (radio.isEnabled()) { then.run(); return; }
            if (window == null || away) { back.give(null, new Exception("Bluetooth is turned off")); return; }
            window.open(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), (r, d) -> { if (r == Activity.RESULT_OK) then.run(); else back.give(null, new Exception("Bluetooth is turned off")); });
        };
        if (all) ui.post(on); else permit(names, Build.VERSION.SDK_INT >= 31 ? "The app is not allowed to use Bluetooth. Allow \"Nearby devices\" in its settings" : "Before Android 12, looking for Bluetooth devices needs the location permission", back, on);
    }

    private void keep(boolean mount, boolean camera, String text) {
        ui.post(() -> {
            // The notification shows that the app goes on, and has STOP on it.
            if ((mount || camera) && !asked && window != null && Build.VERSION.SDK_INT >= 33) { asked = true; window.permit(new String[] {Manifest.permission.POST_NOTIFICATIONS}, yes -> KeepService.refresh(app)); }
            KeepService.set(app, mount, camera, text);
        });
    }

    private void settings(String page) {
        Intent i = "bluetooth".equals(page) ? new Intent(Settings.ACTION_BLUETOOTH_SETTINGS) : "network-wifi".equals(page) ? new Intent(Settings.ACTION_WIFI_SETTINGS) : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app.getPackageName(), null));
        app.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    /** Only the servers that app/online.js uses. */
    private static final List<String> SERVERS = Arrays.asList("celestrak.org", "alasky.cds.unistra.fr", "alaskybis.cds.unistra.fr");
    private JSONObject http(String url, String agent) throws Exception {
        URL u = new URL(url);
        if (!"https".equals(u.getProtocol()) || !SERVERS.contains(u.getHost())) throw new Exception("Not a server that this app uses");
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        try {
            c.setConnectTimeout(12000); c.setReadTimeout(20000); c.setRequestProperty("User-Agent", agent);
            int status = c.getResponseCode();
            byte[] body = new byte[0];
            if (status == 200) try (InputStream in = c.getInputStream()) { body = all(in, 8 << 20); }
            return new JSONObject().put("status", status).put("body", text(body));
        } finally { c.disconnect(); }
    }
    static byte[] all(InputStream in, int most) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] b = new byte[65536];
        for (int n; (n = in.read(b)) > 0; ) { out.write(b, 0, n); if (out.size() > most) throw new IOException("Too much data"); }
        return out.toByteArray();
    }

    private void pick(Intent i, Answer back, java.util.function.Consumer<Uri> then) {
        ui.post(() -> { if (window == null) { back.give(null, null); return; } window.open(i, (r, d) -> { if (r != Activity.RESULT_OK || d == null || d.getData() == null) back.give(null, null); else then.accept(d.getData()); }); });
    }
    private void openFile(String type, Answer back) {
        pick(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type), back, uri -> work.execute(() -> {
            try (InputStream in = app.getContentResolver().openInputStream(uri)) { back.give(text(all(in, 16 << 20)), null); } catch (Exception e) { back.give(null, new Exception("That file could not be read")); }
        }));
    }
    private void saveText(String name, String text, Answer back) {
        pick(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(name.endsWith(".json") ? "application/json" : "text/plain").putExtra(Intent.EXTRA_TITLE, name), back, uri -> work.execute(() -> {
            try (OutputStream out = app.getContentResolver().openOutputStream(uri, "wt")) { out.write(text.getBytes(StandardCharsets.UTF_8)); back.give(true, null); } catch (Exception e) { back.give(null, new Exception("The file could not be saved")); }
        }));
    }
    private void share(JSONArray paths, Answer back) throws Exception {
        String[] all = new String[paths.length()]; boolean jpeg = true;
        for (int i = 0; i < all.length; i++) { all[i] = files.at(paths.getString(i)).getPath(); jpeg &= all[i].toLowerCase(java.util.Locale.ROOT).matches(".*\\.jpe?g"); }
        String type = jpeg ? "image/jpeg" : "*/*"; ArrayList<Uri> uris = new ArrayList<>(); int[] left = {all.length};
        // The gallery of the phone knows the pictures by an address that other apps may read.
        MediaScannerConnection.scanFile(app, all, null, (path, uri) -> ui.post(() -> {
            if (uri != null) uris.add(uri);
            if (--left[0] > 0) return;
            if (uris.isEmpty()) { back.give(null, new Exception("Android could not share that picture")); return; }
            Intent i = uris.size() == 1 ? new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris.get(0)) : new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            ClipData clip = ClipData.newRawUri("", uris.get(0)); for (int k = 1; k < uris.size(); k++) clip.addItem(new ClipData.Item(uris.get(k)));
            i.setType(type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).setClipData(clip);
            app.startActivity(Intent.createChooser(i, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); back.give(null, null);
        }));
    }

    /** The user swiped the app away. The page says goodbye to the camera and the mount, then everything ends, unless the app was opened again meanwhile. */
    void close() { event("close"); ui.postDelayed(this::end, 4000); }
    private void end() {
        if (window != null && !away) return;
        ble.close(); net.closeAll(); sky.on(false); KeepService.set(app, false, false, "");
        ui.postDelayed(() -> { if (window == null || away) android.os.Process.killProcess(android.os.Process.myPid()); }, 300);
    }
}
