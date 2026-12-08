package com.nightdrive.nav.update;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Updates the app from the GitHub repo's latest release. Each push to main builds an APK
 * and publishes it as release "build-N", where N is the build's versionCode; the app
 * installs it if N is newer than its own and it is signed with the same key.
 *
 * The first update shows Android's "Do you want to update this app?" screen. After that the
 * app is the installer of record, so later updates install without asking (Android 12+).
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String TAG = "AppUpdater";
    static final String REPO = "cfranyota/Vibe-Navigation";
    private static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final Pattern BUILD_TAG = Pattern.compile("build-(\\d+)");

    private static volatile AppUpdaterPlugin instance;
    private final ExecutorService exec = Executors.newSingleThreadExecutor();
    private volatile boolean busy;

    @Override
    public void load() { instance = this; }

    private PackageManager pm() { return getContext().getPackageManager(); }

    private PackageInfo self(int flags) throws PackageManager.NameNotFoundException {
        return pm().getPackageInfo(getContext().getPackageName(), flags);
    }

    private static long code(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || pm().canRequestPackageInstalls();
    }

    @PluginMethod
    public void info(PluginCall call) {
        try {
            PackageInfo p = self(0);
            JSObject r = new JSObject();
            r.put("versionCode", code(p));
            r.put("versionName", p.versionName);
            r.put("repo", REPO);
            r.put("canInstall", canInstall());
            call.resolve(r);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    /** Ask GitHub for the latest release and say whether it is newer than this build. */
    @PluginMethod
    public void check(PluginCall call) {
        exec.execute(() -> {
            try {
                long current = code(self(0));
                HttpURLConnection c = open(LATEST);
                c.setRequestProperty("Accept", "application/vnd.github+json");
                int status = c.getResponseCode();
                JSObject r = new JSObject();
                r.put("current", current);
                if (status == 404) {                       // no releases yet
                    r.put("available", false);
                    r.put("latest", current);
                    call.resolve(r);
                    return;
                }
                if (status != 200) throw new IOException("GitHub answered " + status);
                JSONObject rel = new JSONObject(readText(c.getInputStream()));
                Matcher m = BUILD_TAG.matcher(rel.optString("tag_name"));
                long latest = m.find() ? Long.parseLong(m.group(1)) : 0;
                String url = null;
                long size = 0;
                JSONArray assets = rel.optJSONArray("assets");
                for (int i = 0; assets != null && i < assets.length(); i++) {
                    JSONObject a = assets.getJSONObject(i);
                    if (a.optString("name").endsWith(".apk")) {
                        url = a.optString("browser_download_url");
                        size = a.optLong("size");
                        break;
                    }
                }
                r.put("latest", latest);
                r.put("available", url != null && latest > current);
                r.put("url", url);
                r.put("size", size);
                r.put("name", rel.optString("name"));
                r.put("notes", rel.optString("body"));
                call.resolve(r);
            } catch (Exception e) {
                Log.w(TAG, "Update check failed", e);
                call.reject(message(e));
            }
        });
    }

    /** Download the release APK, check it, and hand it to Android's package installer. */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://github.com/" + REPO + "/releases/download/")) {
            call.reject("Not an update from " + REPO);
            return;
        }
        if (!canInstall()) {
            // Android asks once whether this app may install apps; open that switch.
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            } catch (Exception ignored) { }
            call.reject("Allow installing updates, then try again", "PERMISSION");
            return;
        }
        if (busy) { call.reject("Already updating"); return; }
        busy = true;
        exec.execute(() -> {
            try {
                File apk = new File(getContext().getCacheDir(), "update.apk");
                download(url, apk);
                checkApk(apk);
                startInstall(apk);
                call.resolve();
            } catch (Exception e) {
                Log.w(TAG, "Update failed", e);
                call.reject(message(e));
            } finally {
                busy = false;
            }
        });
    }

    private void download(String url, File out) throws IOException {
        HttpURLConnection c = open(url);
        if (c.getResponseCode() != 200) throw new IOException("Download failed (" + c.getResponseCode() + ")");
        long total = c.getContentLengthLong();
        long done = 0, lastSent = 0;
        try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(out)) {
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) > 0; ) {
                o.write(buf, 0, n);
                done += n;
                if (done - lastSent > 256 * 1024 || done == total) {
                    lastSent = done;
                    JSObject p = new JSObject();
                    p.put("done", done);
                    p.put("total", total);
                    notifyListeners("progress", p);
                }
            }
        }
    }

    /** Same app, newer build, same signing key: otherwise Android would refuse it anyway. */
    private void checkApk(File apk) throws Exception {
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo a = pm().getPackageArchiveInfo(apk.getPath(), flags);
        if (a == null) throw new IOException("The download isn't a valid app");
        PackageInfo me = self(flags);
        if (!me.packageName.equals(a.packageName)) throw new IOException("The download is a different app");
        if (code(a) <= code(me)) throw new IOException("The download isn't newer than this version");
        Signature[] mine = signers(me), theirs = signers(a);
        if (mine != null && theirs != null && !Arrays.equals(mine, theirs)) {
            throw new IOException("The update is signed with a different key, so Android won't install it over this copy");
        }
    }

    private static Signature[] signers(PackageInfo p) {
        if (Build.VERSION.SDK_INT >= 28) {
            return p.signingInfo == null ? null : p.signingInfo.getApkContentsSigners();
        }
        return p.signatures;
    }

    private void startInstall(File apk) throws IOException {
        Context ctx = getContext();
        PackageInstaller pi = pm().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (OutputStream o = s.openWrite("base.apk", 0, apk.length()); InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
                s.fsync(o);
            }
            Intent status = new Intent(ctx, UpdateReceiver.class).setAction(UpdateReceiver.ACTION_STATUS);
            int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(ctx, id, status, fl).getIntentSender());
        }
    }

    /** The installer reported a failure (the app keeps running in that case). */
    static void reportFailure(String msg) {
        AppUpdaterPlugin p = instance;
        if (p == null) return;
        JSObject r = new JSObject();
        r.put("message", msg == null ? "The update didn't install" : msg);
        p.notifyListeners("failed", r);
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "VibeNavigation-Android");
        return c;
    }

    private static String readText(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            for (int n; (n = s.read(buf)) > 0; ) b.write(buf, 0, n);
            return b.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static String message(Exception e) {
        if (e instanceof java.net.UnknownHostException) return "No internet connection";
        String m = e.getMessage();
        return m == null ? e.getClass().getSimpleName() : m;
    }
}
