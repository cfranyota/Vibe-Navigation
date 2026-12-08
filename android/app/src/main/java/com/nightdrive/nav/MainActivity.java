package com.nightdrive.nav;

import android.os.Bundle;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.nightdrive.nav.offline.OfflineMapsPlugin;
import com.nightdrive.nav.offline.OfflineWebViewClient;
import com.nightdrive.nav.update.AppUpdaterPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OfflineMapsPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        // Serve downloaded offline map tiles to the web map.
        bridge.setWebViewClient(new OfflineWebViewClient(bridge));
        goFullScreen();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) goFullScreen();
    }

    // Hide the status and navigation bars so the map uses the whole screen, like an
    // in-car display. Swiping from an edge brings them back for a moment.
    private void goFullScreen() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }
}
