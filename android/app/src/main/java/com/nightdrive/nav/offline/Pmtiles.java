package com.nightdrive.nav.offline;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;

/**
 * Minimal PMTiles v3 support (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md):
 * header and directory parsing, Hilbert tile ids, and HTTP range reads.
 * Plain Java (no Android APIs) so it can be tested on a desktop JVM.
 */
public final class Pmtiles {
    private Pmtiles() {}

    public static final int COMPRESSION_NONE = 1;
    public static final int COMPRESSION_GZIP = 2;
    public static final int HEADER_BYTES = 127;

    public static final class Header {
        public long rootOffset, rootLength, metaOffset, metaLength, leafOffset, leafLength, dataOffset, dataLength;
        public int internalCompression, tileCompression, tileType, minZoom, maxZoom;
        public double minLon, minLat, maxLon, maxLat;
    }

    public static Header parseHeader(byte[] b) throws IOException {
        if (b.length < HEADER_BYTES || !"PMTiles".equals(new String(b, 0, 7, StandardCharsets.US_ASCII)) || b[7] != 3) {
            throw new IOException("Not a PMTiles v3 archive");
        }
        ByteBuffer bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        Header h = new Header();
        h.rootOffset = bb.getLong(8);
        h.rootLength = bb.getLong(16);
        h.metaOffset = bb.getLong(24);
        h.metaLength = bb.getLong(32);
        h.leafOffset = bb.getLong(40);
        h.leafLength = bb.getLong(48);
        h.dataOffset = bb.getLong(56);
        h.dataLength = bb.getLong(64);
        h.internalCompression = b[97] & 0xff;
        h.tileCompression = b[98] & 0xff;
        h.tileType = b[99] & 0xff;
        h.minZoom = b[100] & 0xff;
        h.maxZoom = b[101] & 0xff;
        h.minLon = bb.getInt(102) / 1e7;
        h.minLat = bb.getInt(106) / 1e7;
        h.maxLon = bb.getInt(110) / 1e7;
        h.maxLat = bb.getInt(114) / 1e7;
        return h;
    }

    /** A directory as parallel arrays. runs[i] == 0 marks a pointer to a leaf directory. */
    public static final class Directory {
        public final int size;
        public final long[] ids;
        public final int[] runs;
        public final long[] offsets;
        public final int[] lengths;

        Directory(int n) {
            size = n;
            ids = new long[n];
            runs = new int[n];
            offsets = new long[n];
            lengths = new int[n];
        }
    }

    public static Directory parseDirectory(byte[] raw) throws IOException {
        int[] pos = {0};
        int n = (int) varint(raw, pos);
        Directory d = new Directory(n);
        long last = 0;
        for (int i = 0; i < n; i++) { last += varint(raw, pos); d.ids[i] = last; }
        for (int i = 0; i < n; i++) d.runs[i] = (int) varint(raw, pos);
        for (int i = 0; i < n; i++) d.lengths[i] = (int) varint(raw, pos);
        for (int i = 0; i < n; i++) {
            long v = varint(raw, pos);
            d.offsets[i] = (v == 0 && i > 0) ? d.offsets[i - 1] + d.lengths[i - 1] : v - 1;
        }
        return d;
    }

    private static long varint(byte[] b, int[] pos) throws IOException {
        long result = 0;
        int shift = 0;
        while (true) {
            if (pos[0] >= b.length) throw new IOException("Truncated directory");
            int c = b[pos[0]++] & 0xff;
            result |= (long) (c & 0x7f) << shift;
            if ((c & 0x80) == 0) return result;
            shift += 7;
            if (shift > 63) throw new IOException("Bad varint");
        }
    }

    public static byte[] decompress(byte[] data, int compression) throws IOException {
        if (compression == COMPRESSION_NONE || compression == 0) return data;
        if (compression != COMPRESSION_GZIP) throw new IOException("Unsupported compression " + compression);
        try (InputStream in = new GZIPInputStream(new java.io.ByteArrayInputStream(data))) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(data.length * 3);
            byte[] buf = new byte[16384];
            int r;
            while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
            return out.toByteArray();
        }
    }

    /** Z/X/Y to the archive's Hilbert tile id (port of zxyToTileId in the reference implementation). */
    public static long zxyToId(int z, long x, long y) {
        long acc = ((1L << z) * (1L << z) - 1) / 3;
        int a = z - 1;
        long tx = x, ty = y;
        for (long s = 1L << a; s > 0; s >>= 1) {
            long rx = tx & s;
            long ry = ty & s;
            acc += ((3 * rx) ^ ry) * (1L << a);
            if (ry == 0) {
                if (rx != 0) {
                    long nx = s - 1 - ty, ny = s - 1 - tx;
                    tx = nx; ty = ny;
                } else {
                    long t = tx; tx = ty; ty = t;
                }
            }
            a--;
        }
        return acc;
    }

    public static long lonToX(double lon, int z) {
        long n = 1L << z;
        long x = (long) Math.floor((lon + 180) / 360 * n);
        return Math.max(0, Math.min(n - 1, x));
    }

    public static long latToY(double lat, int z) {
        long n = 1L << z;
        double r = Math.toRadians(Math.max(-85.0511, Math.min(85.0511, lat)));
        long y = (long) Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
        return Math.max(0, Math.min(n - 1, y));
    }

    /** Number of tiles covering a bounding box at zoom levels minZ..maxZ. */
    public static long tileCount(double w, double s, double e, double n, int minZ, int maxZ) {
        long total = 0;
        for (int z = minZ; z <= maxZ; z++) {
            total += (lonToX(e, z) - lonToX(w, z) + 1) * (latToY(s, z) - latToY(n, z) + 1);
        }
        return total;
    }

    /* ─────────────── HTTP range reads ─────────────── */

    public static byte[] fetchRange(String url, long offset, long length) throws IOException {
        IOException last = null;
        for (int attempt = 0; attempt < 4; attempt++) {
            if (attempt > 0) {
                try { Thread.sleep(800L * attempt); } catch (InterruptedException ie) { throw new IOException("Interrupted"); }
            }
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) URI.create(url).toURL().openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                c.setRequestProperty("Range", "bytes=" + offset + "-" + (offset + length - 1));
                c.setRequestProperty("User-Agent", "NightdriveNav/1.0 (offline maps)");
                int code = c.getResponseCode();
                if (code != 206) throw new IOException("HTTP " + code + " for range request");
                byte[] out = new byte[(int) length];
                try (InputStream in = c.getInputStream()) {
                    int read = 0;
                    while (read < length) {
                        int r = in.read(out, read, (int) length - read);
                        if (r < 0) throw new IOException("Connection closed early");
                        read += r;
                    }
                }
                return out;
            } catch (IOException ex) {
                last = ex;
            } finally {
                if (c != null) c.disconnect();
            }
        }
        throw last;
    }

    public static String fetchText(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) URI.create(url).toURL().openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "NightdriveNav/1.0 (offline maps)");
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int r;
            while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
            return out.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }
}
