package com.nightdrive.nav.offline;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Runs state downloads independently of the screen. Jobs live in the app process, which a
 * foreground service ({@link OfflineDownloadService}) keeps alive with a progress notification
 * while anything is downloading. Unfinished jobs are remembered and resumed on the next launch;
 * a dropped connection is retried with back-off instead of failing.
 */
public final class OfflineDownloads {
    private static final String TAG = "OfflineDownloads";
    private static final String PREFS = "offline_downloads";
    private static final String KEY_PENDING = "pending";
    private static final int MAX_ATTEMPTS = 30;

    /** What a job is doing right now; read by the plugin and the notification. */
    public static final class Status {
        public final String id, name;
        public volatile String phase = "checking";   // checking | downloading | waiting
        public volatile long done, total;
        public volatile String note = "";
        Status(String id, String name) { this.id = id; this.name = name; }
    }

    public interface Events {
        void onProgress(Status s);
        void onDone(String id, String name);
        void onFailed(String id, String name, String message, boolean cancelled);
    }

    private static OfflineDownloads instance;

    public static synchronized OfflineDownloads get(Context ctx) {
        if (instance == null) instance = new OfflineDownloads(ctx.getApplicationContext());
        return instance;
    }

    private final Context ctx;
    private final File root;
    private final ExecutorService exec = Executors.newCachedThreadPool();
    private final Map<String, Status> active = new ConcurrentHashMap<>();
    private final Map<String, RegionDownloader> running = new ConcurrentHashMap<>();
    private final Map<String, Boolean> cancelRequested = new ConcurrentHashMap<>();
    private volatile Events events;

    private OfflineDownloads(Context ctx) {
        this.ctx = ctx;
        root = new File(ctx.getFilesDir(), "offline-maps");
        //noinspection ResultOfMethodCallIgnored
        root.mkdirs();
    }

    public File root() { return root; }
    public void setEvents(Events e) { events = e; }
    public Collection<Status> active() { return active.values(); }
    public boolean isBusy() { return !active.isEmpty(); }

    /** Start (or resume) a download. Safe to call again for a job that is already running. */
    public synchronized void start(String id, String name, double[] bounds, int maxZoom, String build) {
        if (active.containsKey(id)) return;
        savePending(id, name, bounds, maxZoom, build);
        Status st = new Status(id, name);
        active.put(id, st);
        cancelRequested.remove(id);
        OfflineDownloadService.start(ctx);
        exec.execute(() -> run(st, bounds, maxZoom, build));
    }

    /** Resume downloads that were unfinished when the app last stopped. */
    public synchronized void resumePending() {
        JSONArray pending = loadPending();
        for (int i = 0; i < pending.length(); i++) {
            JSONObject j = pending.optJSONObject(i);
            if (j == null) continue;
            JSONArray b = j.optJSONArray("bounds");
            if (b == null || b.length() != 4) continue;
            double[] bounds = {b.optDouble(0), b.optDouble(1), b.optDouble(2), b.optDouble(3)};
            String build = j.optString("build", null);
            if (build == null) continue;
            start(j.optString("id"), j.optString("name"), bounds, j.optInt("maxzoom", 15), build);
        }
    }

    public void cancel(String id) {
        cancelRequested.put(id, true);
        RegionDownloader d = running.get(id);
        if (d != null) d.cancel();
    }

    public void cancelAll() {
        for (String id : new ArrayList<>(active.keySet())) cancel(id);
    }

    private void run(Status st, double[] bounds, int maxZoom, String build) {
        String url = "https://build.protomaps.com/" + build + ".pmtiles";
        String failure = null;
        boolean cancelled = false;
        for (int attempt = 1; ; attempt++) {
            if (Boolean.TRUE.equals(cancelRequested.get(st.id))) { cancelled = true; break; }
            RegionDownloader d = new RegionDownloader(st.id, st.name, url, build,
                bounds[0], bounds[1], bounds[2], bounds[3], 0, maxZoom);
            running.put(st.id, d);
            try {
                st.phase = "checking";
                st.note = "";
                emit(st);
                d.plan(null);
                if (d.fetchBytes > root.getUsableSpace() + partBytes(st.id) - 200L * 1024 * 1024) {
                    failure = "Not enough free space on this device";
                    break;
                }
                final long[] last = {0};
                d.download(root, (phase, done, total) -> {
                    st.phase = phase;
                    st.done = done;
                    st.total = total;
                    long now = System.currentTimeMillis();
                    if (now - last[0] >= 400 || done >= total) { last[0] = now; emit(st); }
                });
                break;   // success
            } catch (IOException e) {
                if (d.isCancelled() || Boolean.TRUE.equals(cancelRequested.get(st.id))) { cancelled = true; break; }
                Log.w(TAG, "Attempt " + attempt + " failed for " + st.id, e);
                if (attempt >= MAX_ATTEMPTS) { failure = message(e); break; }
                // Lost connection, server hiccup, …: wait and resume from what's saved.
                long wait = Math.min(60, 5L * attempt);
                st.phase = "waiting";
                st.note = "Connection lost · retrying";
                emit(st);
                if (!sleep(st.id, wait * 1000)) { cancelled = true; break; }
            } catch (RuntimeException e) {
                Log.e(TAG, "Download crashed for " + st.id, e);
                failure = message(e);
                break;
            } finally {
                running.remove(st.id);
            }
        }

        active.remove(st.id);
        cancelRequested.remove(st.id);
        removePending(st.id);
        if (cancelled || failure != null) RegionDownloader.deleteTree(new File(root, st.id + ".part"));
        if (!cancelled && failure == null) {
            OfflineMapsPlugin.reloadStores(root);
            Events e = events;
            if (e != null) e.onDone(st.id, st.name);
            OfflineDownloadService.finished(ctx, st.name, null);
        } else {
            Events e = events;
            if (e != null) e.onFailed(st.id, st.name, cancelled ? "Cancelled" : failure, cancelled);
            if (!cancelled) OfflineDownloadService.finished(ctx, st.name, failure);
        }
        OfflineDownloadService.refresh(ctx);
    }

    private boolean sleep(String id, long ms) {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) {
            if (Boolean.TRUE.equals(cancelRequested.get(id))) return false;
            try { Thread.sleep(500); } catch (InterruptedException e) { return false; }
        }
        return true;
    }

    private long partBytes(String id) {
        File f = new File(new File(root, id + ".part"), "data.bin");
        return f.exists() ? f.length() : 0;
    }

    private void emit(Status st) {
        Events e = events;
        if (e != null) e.onProgress(st);
        OfflineDownloadService.refresh(ctx);
    }

    private static String message(Exception e) {
        if (e instanceof java.net.UnknownHostException) return "No internet connection";
        String m = e.getMessage();
        return m == null ? e.getClass().getSimpleName() : m;
    }

    /* ─────────────── unfinished jobs, kept across restarts ─────────────── */

    private SharedPreferences prefs() { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private synchronized JSONArray loadPending() {
        try { return new JSONArray(prefs().getString(KEY_PENDING, "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }

    private synchronized void savePending(String id, String name, double[] bounds, int maxZoom, String build) {
        try {
            JSONArray list = loadPending();
            JSONArray next = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                JSONObject j = list.optJSONObject(i);
                if (j != null && !id.equals(j.optString("id"))) next.put(j);
            }
            JSONObject j = new JSONObject();
            j.put("id", id);
            j.put("name", name);
            JSONArray b = new JSONArray();
            for (double v : bounds) b.put(v);
            j.put("bounds", b);
            j.put("maxzoom", maxZoom);
            j.put("build", build);
            next.put(j);
            prefs().edit().putString(KEY_PENDING, next.toString()).apply();
        } catch (Exception e) {
            Log.w(TAG, "Could not save pending download", e);
        }
    }

    private synchronized void removePending(String id) {
        JSONArray list = loadPending();
        JSONArray next = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject j = list.optJSONObject(i);
            if (j != null && !id.equals(j.optString("id"))) next.put(j);
        }
        prefs().edit().putString(KEY_PENDING, next.toString()).apply();
    }

    static boolean atLeast(int sdk) { return Build.VERSION.SDK_INT >= sdk; }

    static Intent serviceIntent(Context ctx) { return new Intent(ctx, OfflineDownloadService.class); }
}
