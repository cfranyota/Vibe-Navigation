package com.nightdrive.nav.offline;

import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Downloads US states (or any bounding box) of OpenStreetMap vector tiles from the daily
 * Protomaps planet build, keeps them on the device, and serves them to the map through
 * {@link OfflineWebViewClient} at https://localhost/_offline/tiles/{z}/{x}/{y}.mvt.
 */
@CapacitorPlugin(name = "OfflineMaps")
public class OfflineMapsPlugin extends Plugin implements OfflineDownloads.Events {
    private static final String TAG = "OfflineMaps";
    private static final String BUILDS = "https://build-metadata.protomaps.dev/builds.json";
    private static final String BUILD_BASE = "https://build.protomaps.com/";

    /** Downloaded regions, shared with the WebView client that serves their tiles. */
    static final List<RegionStore> STORES = new CopyOnWriteArrayList<>();

    private File root;
    private OfflineDownloads downloads;
    /** Planned (sized) regions, reused when the download starts. */
    private final Map<String, RegionDownloader> jobs = new ConcurrentHashMap<>();
    private final ExecutorService exec = Executors.newCachedThreadPool();
    private volatile String build;

    @Override
    public void load() {
        downloads = OfflineDownloads.get(getContext());
        root = downloads.root();
        reloadStores(root);
        downloads.setEvents(this);
        // Finish anything that was still downloading when the app last closed.
        downloads.resumePending();
    }

    /** Find a tile in any downloaded region (plain MVT bytes), or null. */
    public static byte[] findTile(int z, long x, long y) {
        for (RegionStore s : STORES) {
            try {
                byte[] t = s.getTile(z, x, y);
                if (t != null) return t;
            } catch (IOException e) {
                Log.w(TAG, "Tile read failed in " + s.id, e);
            }
        }
        return null;
    }

    static synchronized void reloadStores(File root) {
        for (RegionStore s : STORES) {
            try { s.close(); } catch (IOException ignored) { }
        }
        List<RegionStore> fresh = new ArrayList<>();
        File[] dirs = root.listFiles();
        if (dirs != null) {
            for (File d : dirs) {
                if (!d.isDirectory()) continue;
                if (d.getName().endsWith(".part")) { RegionDownloader.deleteTree(d); continue; }
                try {
                    fresh.add(RegionStore.open(d));
                } catch (Exception e) {
                    Log.w(TAG, "Skipping broken region " + d, e);
                }
            }
        }
        STORES.clear();
        STORES.addAll(fresh);
    }

    private String latestBuild() throws IOException {
        if (build != null) return build;
        String json = Pmtiles.fetchText(BUILDS);
        Matcher m = Pattern.compile("\"key\"\\s*:\\s*\"(\\d{8}\\.pmtiles)\"").matcher(json);
        String best = null;
        while (m.find()) if (best == null || m.group(1).compareTo(best) > 0) best = m.group(1);
        if (best == null) throw new IOException("No map builds listed");
        build = best;
        return best;
    }

    private RegionDownloader jobFor(PluginCall call) throws IOException {
        String id = call.getString("id");
        RegionDownloader existing = jobs.get(id);
        if (existing != null && !existing.isCancelled()) return existing;
        JSArray b = call.getArray("bounds");
        String key = latestBuild();
        try {
            RegionDownloader d = new RegionDownloader(
                id, call.getString("name", id), BUILD_BASE + key, key.replace(".pmtiles", ""),
                b.getDouble(0), b.getDouble(1), b.getDouble(2), b.getDouble(3),
                0, call.getInt("maxzoom", 15));
            jobs.put(id, d);
            return d;
        } catch (Exception e) {
            throw new IOException("Bad bounds", e);
        }
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSObject ret = new JSObject();
        JSArray regions = new JSArray();
        for (RegionStore s : STORES) {
            JSObject r = new JSObject();
            r.put("id", s.id);
            r.put("name", s.name);
            r.put("bytes", s.bytes);
            r.put("minzoom", s.minZoom);
            r.put("maxzoom", s.maxZoom);
            r.put("downloaded", s.downloaded);
            r.put("build", s.build);
            JSArray bounds = new JSArray();
            for (double v : new double[] {s.west, s.south, s.east, s.north}) bounds.put((Object) v);
            r.put("bounds", bounds);
            regions.put(r);
        }
        ret.put("regions", regions);
        JSArray active = new JSArray();
        for (OfflineDownloads.Status st : downloads.active()) active.put(statusJson(st));
        ret.put("active", active);
        ret.put("freeBytes", root.getUsableSpace());
        call.resolve(ret);
    }

    /** Work out the download size for a region without downloading it. */
    @PluginMethod
    public void plan(PluginCall call) {
        if (call.getString("id") == null || call.getArray("bounds") == null) { call.reject("id and bounds are required"); return; }
        exec.execute(() -> {
            try {
                RegionDownloader d = jobFor(call);
                d.plan(null);
                JSObject r = new JSObject();
                r.put("id", d.id);
                r.put("bytes", d.fetchBytes);
                r.put("stored", d.contentBytes);
                r.put("maxzoom", d.maxZoom);
                r.put("freeBytes", root.getUsableSpace());
                call.resolve(r);
            } catch (Exception e) {
                Log.w(TAG, "Plan failed", e);
                jobs.remove(call.getString("id"));
                call.reject(message(e));
            }
        });
    }

    /**
     * Start downloading a region. It keeps going in the background (foreground service with a
     * notification). Progress arrives as "progress" events, then "done" or "failed".
     */
    @PluginMethod
    public void download(PluginCall call) {
        String id = call.getString("id");
        JSArray b = call.getArray("bounds");
        if (id == null || b == null) { call.reject("id and bounds are required"); return; }
        askForNotifications();
        exec.execute(() -> {
            try {
                double[] bounds = {b.getDouble(0), b.getDouble(1), b.getDouble(2), b.getDouble(3)};
                String key = latestBuild().replace(".pmtiles", "");
                jobs.remove(id);
                downloads.start(id, call.getString("name", id), bounds, call.getInt("maxzoom", 15), key);
                call.resolve();
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        downloads.cancel(call.getString("id", ""));
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id", "");
        exec.execute(() -> {
            synchronized (this) {
                for (RegionStore s : STORES) {
                    if (s.id.equals(id)) {
                        STORES.remove(s);
                        try { s.close(); } catch (IOException ignored) { }
                    }
                }
                RegionDownloader.deleteTree(new File(root, id));
            }
            call.resolve();
        });
    }

    private static JSObject statusJson(OfflineDownloads.Status st) {
        JSObject s = new JSObject();
        s.put("id", st.id);
        s.put("name", st.name);
        s.put("phase", st.phase);
        s.put("done", st.done);
        s.put("total", st.total);
        s.put("note", st.note);
        return s;
    }

    @Override
    public void onProgress(OfflineDownloads.Status st) { notifyListeners("progress", statusJson(st)); }

    @Override
    public void onDone(String id, String name) {
        JSObject r = new JSObject();
        r.put("id", id);
        notifyListeners("done", r);
    }

    @Override
    public void onFailed(String id, String name, String message, boolean cancelled) {
        JSObject r = new JSObject();
        r.put("id", id);
        r.put("cancelled", cancelled);
        r.put("message", message);
        notifyListeners("failed", r);
    }

    /** Android 13+: the download notification needs permission; downloads work either way. */
    private void askForNotifications() {
        if (android.os.Build.VERSION.SDK_INT < 33 || getActivity() == null) return;
        String perm = android.Manifest.permission.POST_NOTIFICATIONS;
        if (androidx.core.content.ContextCompat.checkSelfPermission(getContext(), perm) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(), new String[] {perm}, 4100);
        }
    }

    private static String message(Exception e) {
        String m = e.getMessage();
        if (e instanceof java.net.UnknownHostException) return "No internet connection";
        return m == null ? e.getClass().getSimpleName() : m;
    }
}
