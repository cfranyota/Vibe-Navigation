package com.nightdrive.nav.offline;

import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.MappedByteBuffer;
import java.nio.channels.FileChannel;
import java.util.Properties;

/** Read access to a region written by {@link RegionDownloader}. Thread-safe. */
public final class RegionStore implements Closeable {
    public final File dir;
    public final String id, name, build;
    public final double west, south, east, north;
    public final int minZoom, maxZoom, tileCompression;
    public final long bytes, downloaded;

    private final int count;
    private final MappedByteBuffer index;
    private final RandomAccessFile data;
    private final FileChannel channel;

    private RegionStore(File dir, Properties p) throws IOException {
        this.dir = dir;
        id = p.getProperty("id", dir.getName());
        name = p.getProperty("name", id);
        build = p.getProperty("build", "");
        String[] b = p.getProperty("bounds").split(",");
        west = Double.parseDouble(b[0]);
        south = Double.parseDouble(b[1]);
        east = Double.parseDouble(b[2]);
        north = Double.parseDouble(b[3]);
        minZoom = Integer.parseInt(p.getProperty("minzoom", "0"));
        maxZoom = Integer.parseInt(p.getProperty("maxzoom", "15"));
        tileCompression = Integer.parseInt(p.getProperty("tileCompression", "2"));
        bytes = Long.parseLong(p.getProperty("bytes", "0"));
        downloaded = Long.parseLong(p.getProperty("downloaded", "0"));

        try (RandomAccessFile idx = new RandomAccessFile(new File(dir, "index.bin"), "r")) {
            index = idx.getChannel().map(FileChannel.MapMode.READ_ONLY, 0, idx.length());
        }
        index.order(ByteOrder.LITTLE_ENDIAN);
        if (index.get(0) != 'N' || index.get(1) != 'D' || index.get(2) != 'O' || index.get(3) != 'F') {
            throw new IOException("Bad index in " + dir);
        }
        count = index.getInt(8);
        data = new RandomAccessFile(new File(dir, "data.bin"), "r");
        channel = data.getChannel();
    }

    public static RegionStore open(File dir) throws IOException {
        Properties p = new Properties();
        try (FileInputStream in = new FileInputStream(new File(dir, "region.properties"))) {
            p.load(in);
        }
        return new RegionStore(dir, p);
    }

    // Index layout after the 16-byte header: ids[count] (8), offsets[count] (8), runs[count] (4), lengths[count] (4).
    private long idAt(int i) { return index.getLong(16 + i * 8); }
    private long offAt(int i) { return index.getLong(16 + count * 8 + i * 8); }
    private int runAt(int i) { return index.getInt(16 + count * 16 + i * 4); }
    private int lenAt(int i) { return index.getInt(16 + count * 20 + i * 4); }

    public boolean covers(int z, double lon, double lat) {
        return z >= minZoom && lon >= west && lon <= east && lat >= south && lat <= north;
    }

    /** The tile's bytes as stored (still compressed), or null if this region doesn't have it. */
    public byte[] getRaw(int z, long x, long y) throws IOException {
        if (z < minZoom || z > maxZoom) return null;
        long tid = Pmtiles.zxyToId(z, x, y);
        int lo = 0, hi = count - 1, found = -1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            long v = idAt(mid);
            if (v <= tid) { found = mid; lo = mid + 1; } else hi = mid - 1;
        }
        if (found < 0 || tid >= idAt(found) + runAt(found)) return null;
        int len = lenAt(found);
        ByteBuffer buf = ByteBuffer.allocate(len);
        long at = offAt(found);
        while (buf.hasRemaining()) {
            int r = channel.read(buf, at + buf.position());
            if (r < 0) throw new IOException("Truncated data in " + dir);
        }
        return buf.array();
    }

    /** The tile as plain Mapbox Vector Tile bytes, or null. */
    public byte[] getTile(int z, long x, long y) throws IOException {
        byte[] raw = getRaw(z, x, y);
        return raw == null ? null : Pmtiles.decompress(raw, tileCompression);
    }

    @Override
    public void close() throws IOException {
        data.close();
    }
}
