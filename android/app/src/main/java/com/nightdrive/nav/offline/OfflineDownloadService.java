package com.nightdrive.nav.offline;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

import com.nightdrive.nav.MainActivity;
import com.nightdrive.nav.R;

/**
 * Keeps the app running while offline maps download: shows a progress notification (with a
 * Cancel button) and holds a CPU wake lock and Wi-Fi lock, so downloads continue with the
 * screen off or another app in front. Stops itself when no downloads are left.
 */
public class OfflineDownloadService extends Service {
    private static final String CHANNEL = "offline_downloads";
    private static final String CHANNEL_DONE = "offline_downloads_done";
    private static final int ID_PROGRESS = 4101;
    private static final int ID_DONE = 4102;
    private static final String ACTION_CANCEL = "com.nightdrive.nav.offline.CANCEL";

    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;
    private static volatile long lastRefresh;

    static void start(Context ctx) {
        ContextCompat.startForegroundService(ctx, OfflineDownloads.serviceIntent(ctx));
    }

    /** Update the progress notification, or stop the service when nothing is downloading. */
    static void refresh(Context ctx) {
        OfflineDownloads dl = OfflineDownloads.get(ctx);
        if (!dl.isBusy()) {
            ctx.stopService(OfflineDownloads.serviceIntent(ctx));
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastRefresh < 900) return;   // notifications are rate-limited by Android
        lastRefresh = now;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(ID_PROGRESS, progressNotification(ctx));
    }

    /** A separate "ready" or "failed" notification once a download ends. */
    static void finished(Context ctx, String name, String failure) {
        createChannels(ctx);
        Notification n = new NotificationCompat.Builder(ctx, CHANNEL_DONE)
            .setSmallIcon(R.drawable.ic_stat_map)
            .setContentTitle(failure == null ? name + " is ready offline" : name + " didn't download")
            .setContentText(failure == null ? "The map now works there without internet." : failure)
            .setContentIntent(openApp(ctx))
            .setAutoCancel(true)
            .build();
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(ID_DONE, n);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels(this);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NightdriveNav:offline-download");
        wake.setReferenceCounted(false);
        wake.acquire(6 * 60 * 60 * 1000L);
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wm != null) {
            int mode = Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_HIGH_PERF : WifiManager.WIFI_MODE_FULL;
            wifi = wm.createWifiLock(mode, "NightdriveNav:offline-download");
            wifi.setReferenceCounted(false);
            wifi.acquire();
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_CANCEL.equals(intent.getAction())) {
            OfflineDownloads.get(this).cancelAll();
        }
        int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        ServiceCompat.startForeground(this, ID_PROGRESS, progressNotification(this), type);
        if (!OfflineDownloads.get(this).isBusy() && (intent == null || !ACTION_CANCEL.equals(intent.getAction()))) {
            // Restarted by the system with nothing to do: pick up unfinished downloads, if any.
            OfflineDownloads.get(this).resumePending();
            if (!OfflineDownloads.get(this).isBusy()) stopSelf();
        }
        return START_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        // Android limits data-sync services to a few hours a day; stop cleanly (work is saved).
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private static void createChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel progress = new NotificationChannel(CHANNEL, "Map downloads", NotificationManager.IMPORTANCE_LOW);
        progress.setDescription("Progress while offline maps download");
        nm.createNotificationChannel(progress);
        NotificationChannel done = new NotificationChannel(CHANNEL_DONE, "Finished map downloads", NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(done);
    }

    private static PendingIntent openApp(Context ctx) {
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static Notification progressNotification(Context ctx) {
        createChannels(ctx);
        OfflineDownloads dl = OfflineDownloads.get(ctx);
        String title = "Preparing offline maps";
        String text = "";
        int pct = 0;
        boolean indeterminate = true;
        int count = 0;
        long done = 0, total = 0;
        for (OfflineDownloads.Status s : dl.active()) {
            count++;
            done += s.done;
            total += s.total;
            title = "Downloading " + s.name;
            if ("waiting".equals(s.phase)) text = s.note;
            else if ("checking".equals(s.phase)) text = "Reading map index…";
        }
        if (count > 1) title = "Downloading " + count + " states";
        if (total > 0) {
            pct = (int) Math.min(100, done * 100 / total);
            indeterminate = false;
            if (text.isEmpty()) text = pct + "% · " + mb(done) + " of " + mb(total);
        }
        Intent cancel = OfflineDownloads.serviceIntent(ctx).setAction(ACTION_CANCEL);
        PendingIntent cancelPi = PendingIntent.getService(ctx, 1, cancel, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_map)
            .setContentTitle(title)
            .setContentText(text)
            .setProgress(100, pct, indeterminate)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openApp(ctx))
            .addAction(0, "Cancel", cancelPi)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    private static String mb(long bytes) {
        return bytes >= 1_000_000_000L ? String.format(java.util.Locale.US, "%.1f GB", bytes / 1e9) : (bytes / 1_000_000) + " MB";
    }
}
