package com.nightdrive.nav.offline;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.BitSet;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Copies one region (a bounding box over a zoom range) out of a remote PMTiles archive into a
 * local folder, using HTTP range requests so only the tiles for that region are downloaded.
 *
 * Steps: plan() reads the archive's directories for the region and works out the exact bytes
 * needed; download() fetches them and writes:
 *   data.bin   tile contents (deduplicated, as compressed in the archive)
 *   index.bin  sorted tile ids with run lengths, offsets and lengths into data.bin
 *   region.properties  name, bounds, zooms, size, source
 * Everything is written to "<id>.part" and renamed to "<id>" when complete; an interrupted
 * download keeps its .part folder and resumes from it.
 */
public final class RegionDownloader {

    public interface Listener {
        void onProgress(String phase, long done, long total);
    }

    /** Tile ids per region are capped so the plan fits comfortably in memory on a tablet. */
    public static final long MAX_TILE_IDS = 4_000_000L;

    private static final int THREADS = 6;
    private static final long MERGE_GAP = 48 * 1024;        // fetch through gaps smaller than this
    private static final long MAX_RANGE = 4L * 1024 * 1024;  // bytes per request

    public final String id, name, url, build;
    public final double west, south, east, north;
    public final int minZoom;
    public int maxZoom;

    private volatile boolean cancelled;
    private Pmtiles.Header header;
    private long[] needed;

    // Planned entries, sorted by tile id.
    private int count;
    private long[] eIds = new long[1024];
    private int[] eRuns = new int[1024];
    private long[] eOffs = new long[1024];
    private int[] eLens = new int[1024];

    public long contentBytes;   // bytes stored on the device
    public long fetchBytes;     // bytes downloaded (content plus small merged gaps)
    public long tileIds;
    public boolean planned;

    public RegionDownloader(String id, String name, String url, String build,
                            double west, double south, double east, double north, int minZoom, int maxZoom) {
        this.id = id;
        this.name = name;
        this.url = url;
        this.build = build;
        this.west = west;
        this.south = south;
        this.east = east;
        this.north = north;
        this.minZoom = minZoom;
        this.maxZoom = maxZoom;
    }

    public void cancel() { cancelled = true; }
    public boolean isCancelled() { return cancelled; }

    private void checkCancel() throws IOException {
        if (cancelled) throw new IOException("Cancelled");
    }

    /* ─────────────── plan ─────────────── */

    public void plan(Listener l) throws IOException {
        if (planned) return;
        if (l != null) l.onProgress("checking", 0, 0);
        byte[] head = Pmtiles.fetchRange(url, 0, 16384);
        header = Pmtiles.parseHeader(head);
        maxZoom = Math.min(maxZoom, header.maxZoom);
        while (maxZoom > minZoom && Pmtiles.tileCount(west, south, east, north, minZoom, maxZoom) > MAX_TILE_IDS) maxZoom--;
        needed = neededIds();
        tileIds = needed.length;

        byte[] rootRaw = Arrays.copyOfRange(head, (int) header.rootOffset, (int) (header.rootOffset + header.rootLength));
        Pmtiles.Directory root = Pmtiles.parseDirectory(Pmtiles.decompress(rootRaw, header.internalCompression));
        ExecutorService pool = Executors.newFixedThreadPool(THREADS);
        try {
            expand(root, pool, l);
        } finally {
            pool.shutdownNow();
        }
        needed = null;

        // Unique contents decide the stored size; merged ranges decide the download size.
        long[] uniq = uniqueContents();
        contentBytes = 0;
        for (long p : uniq) contentBytes += unpackLen(p);
        fetchBytes = 0;
        for (long[] r : ranges(uniq)) fetchBytes += r[1];
        planned = true;
    }

    private long[] neededIds() {
        long total = Pmtiles.tileCount(west, south, east, north, minZoom, maxZoom);
        long[] ids = new long[(int) total];
        int k = 0;
        for (int z = minZoom; z <= maxZoom; z++) {
            long x0 = Pmtiles.lonToX(west, z), x1 = Pmtiles.lonToX(east, z);
            long y0 = Pmtiles.latToY(north, z), y1 = Pmtiles.latToY(south, z);
            for (long x = x0; x <= x1; x++) {
                for (long y = y0; y <= y1; y++) ids[k++] = Pmtiles.zxyToId(z, x, y);
            }
        }
        Arrays.sort(ids);
        return ids;
    }

    /** True if any needed tile id is in [lo, hi). */
    private boolean anyNeeded(long lo, long hi) {
        int i = Arrays.binarySearch(needed, lo);
        if (i >= 0) return true;
        i = -i - 1;
        return i < needed.length && needed[i] < hi;
    }

    /** Walk a directory in order, fetching needed leaf directories in parallel, keeping needed entries. */
    private void expand(Pmtiles.Directory dir, ExecutorService pool, Listener l) throws IOException {
        checkCancel();
        List<Integer> leafIdx = new ArrayList<>();
        boolean[] keep = new boolean[dir.size];
        for (int i = 0; i < dir.size; i++) {
            long lo = dir.ids[i];
            long hi = dir.runs[i] == 0 ? (i + 1 < dir.size ? dir.ids[i + 1] : Long.MAX_VALUE) : lo + dir.runs[i];
            if (!anyNeeded(lo, hi)) continue;
            keep[i] = true;
            if (dir.runs[i] == 0) leafIdx.add(i);
        }
        // Fetch the needed leaves, merging neighbours into one request.
        Pmtiles.Directory[] leaves = new Pmtiles.Directory[dir.size];
        List<Future<?>> jobs = new ArrayList<>();
        int a = 0;
        while (a < leafIdx.size()) {
            int b = a;
            long start = dir.offsets[leafIdx.get(a)];
            long end = start + dir.lengths[leafIdx.get(a)];
            while (b + 1 < leafIdx.size()) {
                int n = leafIdx.get(b + 1);
                if (dir.offsets[n] < end || dir.offsets[n] - end > MERGE_GAP || dir.offsets[n] + dir.lengths[n] - start > MAX_RANGE) break;
                end = dir.offsets[n] + dir.lengths[n];
                b++;
            }
            final int fa = a, fb = b;
            final long fStart = start, fEnd = end;
            jobs.add(pool.submit(() -> {
                if (cancelled) return null;
                byte[] buf = Pmtiles.fetchRange(url, header.leafOffset + fStart, fEnd - fStart);
                for (int j = fa; j <= fb; j++) {
                    int n = leafIdx.get(j);
                    int off = (int) (dir.offsets[n] - fStart);
                    byte[] raw = Arrays.copyOfRange(buf, off, off + dir.lengths[n]);
                    leaves[n] = Pmtiles.parseDirectory(Pmtiles.decompress(raw, header.internalCompression));
                }
                return null;
            }));
            a = b + 1;
        }
        for (int j = 0; j < jobs.size(); j++) {
            try {
                jobs.get(j).get();
            } catch (Exception e) {
                Throwable c = e.getCause() != null ? e.getCause() : e;
                throw c instanceof IOException ? (IOException) c : new IOException(c);
            }
            if (l != null) l.onProgress("checking", 0, 0);
        }
        checkCancel();
        for (int i = 0; i < dir.size; i++) {
            if (!keep[i]) continue;
            if (dir.runs[i] == 0) expand(leaves[i], pool, l);
            else add(dir.ids[i], dir.runs[i], dir.offsets[i], dir.lengths[i]);
        }
    }

    private void add(long tileId, int run, long off, int len) {
        if (count == eIds.length) {
            int n = count * 2;
            eIds = Arrays.copyOf(eIds, n);
            eRuns = Arrays.copyOf(eRuns, n);
            eOffs = Arrays.copyOf(eOffs, n);
            eLens = Arrays.copyOf(eLens, n);
        }
        eIds[count] = tileId;
        eRuns[count] = run;
        eOffs[count] = off;
        eLens[count] = len;
        count++;
    }

    // Offset (< 2^39) and length (< 2^24) packed into one long so contents sort by offset.
    private static long pack(long off, int len) { return (off << 24) | len; }
    private static long unpackOff(long p) { return p >>> 24; }
    private static int unpackLen(long p) { return (int) (p & 0xFFFFFF); }

    private long[] uniqueContents() throws IOException {
        long[] p = new long[count];
        for (int i = 0; i < count; i++) {
            if (eLens[i] >= (1 << 24)) throw new IOException("Tile too large");
            p[i] = pack(eOffs[i], eLens[i]);
        }
        Arrays.sort(p);
        int u = 0;
        for (int i = 0; i < p.length; i++) if (u == 0 || p[i] != p[u - 1]) p[u++] = p[i];
        return Arrays.copyOf(p, u);
    }

    /** Download ranges as {start, length, firstUnique, lastUniqueExclusive}. */
    private static List<long[]> ranges(long[] uniq) {
        List<long[]> out = new ArrayList<>();
        int i = 0;
        while (i < uniq.length) {
            long start = unpackOff(uniq[i]);
            long end = start + unpackLen(uniq[i]);
            int j = i + 1;
            while (j < uniq.length) {
                long o = unpackOff(uniq[j]);
                long e = o + unpackLen(uniq[j]);
                if (o - end > MERGE_GAP || e - start > MAX_RANGE) break;
                end = Math.max(end, e);
                j++;
            }
            out.add(new long[] {start, end - start, i, j});
            i = j;
        }
        return out;
    }

    /* ─────────────── download ─────────────── */

    /**
     * Download the region. Progress is saved as it goes ("<id>.part/done.bits"), so after a lost
     * connection or a restart, calling this again with the same build picks up where it stopped.
     */
    public File download(File parent, Listener l) throws IOException {
        plan(l);
        File part = new File(parent, id + ".part");
        File done = new File(parent, id);

        long[] uniq = uniqueContents();
        long[] local = new long[uniq.length];
        long pos = 0;
        for (int i = 0; i < uniq.length; i++) { local[i] = pos; pos += unpackLen(uniq[i]); }
        List<long[]> rs = ranges(uniq);

        // Resume only if the earlier attempt planned exactly the same download.
        String signature = build + "|" + minZoom + "-" + maxZoom + "|" + uniq.length + "|" + rs.size() + "|" + pos;
        File sigFile = new File(part, "plan.sig");
        File bitsFile = new File(part, "done.bits");
        File dataFile = new File(part, "data.bin");
        boolean resume = signature.equals(readText(sigFile)) && dataFile.length() == pos && new File(part, "index.bin").exists();
        if (!resume) {
            deleteTree(part);
            if (!part.mkdirs()) throw new IOException("Could not create " + part);
            writeIndex(new File(part, "index.bin"), uniq, local);
            writeText(sigFile, signature);
        }
        final BitSet finished = resume ? readBits(bitsFile) : new BitSet(rs.size());

        long already = 0;
        for (int i = finished.nextSetBit(0); i >= 0; i = finished.nextSetBit(i + 1)) already += rs.get(i)[1];
        AtomicLong progress = new AtomicLong(already);
        long total = fetchBytes;
        if (l != null) l.onProgress("downloading", already, total);
        final long[] lastSave = {System.currentTimeMillis()};
        final boolean[] abort = {false};

        ExecutorService pool = Executors.newFixedThreadPool(THREADS);
        try (RandomAccessFile raf = new RandomAccessFile(dataFile, "rw")) {
            if (!resume) raf.setLength(pos);
            FileChannel ch = raf.getChannel();
            List<Future<?>> jobs = new ArrayList<>();
            for (int i = 0; i < rs.size(); i++) {
                if (finished.get(i)) continue;
                final int ri = i;
                final long[] r = rs.get(i);
                jobs.add(pool.submit(() -> {
                    if (cancelled || abort[0]) return null;
                    byte[] buf = Pmtiles.fetchRange(url, header.dataOffset + r[0], r[1]);
                    for (int u = (int) r[2]; u < r[3]; u++) {
                        int off = (int) (unpackOff(uniq[u]) - r[0]);
                        ByteBuffer slice = ByteBuffer.wrap(buf, off, unpackLen(uniq[u]));
                        long at = local[u];
                        while (slice.hasRemaining()) at += ch.write(slice, at);
                    }
                    synchronized (finished) {
                        finished.set(ri);
                        long now = System.currentTimeMillis();
                        if (now - lastSave[0] > 2000) { lastSave[0] = now; writeBits(bitsFile, finished); }
                    }
                    long d = progress.addAndGet(r[1]);
                    if (l != null) l.onProgress("downloading", d, total);
                    return null;
                }));
            }
            for (Future<?> f : jobs) {
                try {
                    f.get();
                } catch (Exception e) {
                    abort[0] = true;
                    Throwable c = e.getCause() != null ? e.getCause() : e;
                    throw c instanceof IOException ? (IOException) c : new IOException(c);
                }
            }
            ch.force(false);
        } catch (IOException e) {
            pool.shutdownNow();
            synchronized (finished) { writeBits(bitsFile, finished); }
            if (cancelled) deleteTree(part);   // keep partial work for a retry unless cancelled
            throw e;
        } finally {
            pool.shutdownNow();
        }
        if (cancelled) { deleteTree(part); }
        checkCancel();

        Properties p = new Properties();
        p.setProperty("id", id);
        p.setProperty("name", name);
        p.setProperty("bounds", west + "," + south + "," + east + "," + north);
        p.setProperty("minzoom", String.valueOf(minZoom));
        p.setProperty("maxzoom", String.valueOf(maxZoom));
        p.setProperty("bytes", String.valueOf(pos));
        p.setProperty("tileCompression", String.valueOf(header.tileCompression));
        p.setProperty("build", build);
        p.setProperty("downloaded", String.valueOf(System.currentTimeMillis()));
        try (FileOutputStream out = new FileOutputStream(new File(part, "region.properties"))) {
            p.store(out, "Nightdrive Nav offline region");
        }
        //noinspection ResultOfMethodCallIgnored
        sigFile.delete();
        //noinspection ResultOfMethodCallIgnored
        bitsFile.delete();
        deleteTree(done);
        if (!part.renameTo(done)) throw new IOException("Could not finish " + done);
        return done;
    }

    private static String readText(File f) {
        if (!f.exists()) return null;
        try { return new String(readAll(f), java.nio.charset.StandardCharsets.UTF_8); }
        catch (IOException e) { return null; }
    }

    private static void writeText(File f, String text) throws IOException {
        try (FileOutputStream out = new FileOutputStream(f)) { out.write(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)); }
    }

    private static BitSet readBits(File f) {
        if (!f.exists()) return new BitSet();
        try { return BitSet.valueOf(readAll(f)); }
        catch (IOException e) { return new BitSet(); }
    }

    private static byte[] readAll(File f) throws IOException {
        byte[] b = new byte[(int) f.length()];
        try (java.io.FileInputStream in = new java.io.FileInputStream(f)) {
            int n = 0;
            while (n < b.length) {
                int r = in.read(b, n, b.length - n);
                if (r < 0) break;
                n += r;
            }
        }
        return b;
    }

    private static void writeBits(File f, BitSet bits) {
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(bits.toByteArray());
            out.getFD().sync();
        } catch (IOException e) {
            return;
        }
        //noinspection ResultOfMethodCallIgnored
        tmp.renameTo(f);
    }

    private void writeIndex(File f, long[] uniq, long[] local) throws IOException {
        ByteBuffer b = ByteBuffer.allocate(16 + count * 24).order(ByteOrder.LITTLE_ENDIAN);
        b.put(new byte[] {'N', 'D', 'O', 'F'});
        b.putInt(1);
        b.putInt(count);
        b.putInt(0);
        for (int i = 0; i < count; i++) b.putLong(eIds[i]);
        for (int i = 0; i < count; i++) {
            int u = Arrays.binarySearch(uniq, pack(eOffs[i], eLens[i]));
            b.putLong(local[u]);
        }
        for (int i = 0; i < count; i++) b.putInt(eRuns[i]);
        for (int i = 0; i < count; i++) b.putInt(eLens[i]);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(b.array());
        }
    }

    public static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
