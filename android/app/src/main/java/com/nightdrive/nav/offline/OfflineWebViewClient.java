package com.nightdrive.nav.offline;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Map;

/** Serves downloaded tiles at https://localhost/_offline/tiles/{z}/{x}/{y}.mvt; everything else goes to Capacitor. */
public class OfflineWebViewClient extends BridgeWebViewClient {
    private static final String PREFIX = "/_offline/tiles/";

    public OfflineWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri u = request.getUrl();
        String path = u.getPath();
        if (path != null && path.startsWith(PREFIX) && "localhost".equals(u.getHost())) {
            return tile(path.substring(PREFIX.length()));
        }
        return super.shouldInterceptRequest(view, request);
    }

    private static WebResourceResponse tile(String zxy) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Cache-Control", "no-store");
        try {
            String[] p = zxy.split("/");
            int z = Integer.parseInt(p[0]);
            long x = Long.parseLong(p[1]);
            long y = Long.parseLong(p[2].replace(".mvt", "").replace(".pbf", ""));
            byte[] t = OfflineMapsPlugin.findTile(z, x, y);
            if (t != null) {
                return new WebResourceResponse("application/x-protobuf", null, 200, "OK", headers, new ByteArrayInputStream(t));
            }
        } catch (RuntimeException ignored) {
            // malformed path: fall through to an empty tile
        }
        // No data here: an empty response draws as an empty tile instead of an error.
        return new WebResourceResponse("application/x-protobuf", null, 204, "No Content", headers, new ByteArrayInputStream(new byte[0]));
    }
}
