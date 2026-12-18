package com.helixorigin.nhreader;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.webkit.CookieManager;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Deque;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android offline download manager + STORE-mode CBZ packer + offline
 * metadata index stored under app-private `filesDir/nh_downloads`.
 */
@CapacitorPlugin(name = "HelixDownloads")
public class HelixDownloadsPlugin extends Plugin {

    private static final String OFFLINE_ORIGIN_PREFIX = "https://localhost/__nh_offline__";
    private static final int MAX_JOB_CONCURRENCY = 4;
    private static final int PAGE_CONCURRENCY = 3;
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final long THROTTLE_MAX_WAIT_MS = 10_000L;
    private static final Pattern NUMBER_SPLIT = Pattern.compile("(\\d+|\\D+)");

    private static final class PageTask {
        final int number;
        final String fileName;
        final List<String> urls;

        PageTask(int number, String fileName, List<String> urls) {
            this.number = number;
            this.fileName = fileName;
            this.urls = urls;
        }
    }

    private static final class JobSpec {
        final int galleryId;
        final String title;
        final String format;
        final String coverExt;
        final List<String> coverUrls;
        final List<PageTask> pages;
        final int maxConcurrency;
        final int throttleKbps;
        final int maxRetries;
        final int retryBaseDelaySec;

        JobSpec(
            int galleryId,
            String title,
            String format,
            String coverExt,
            List<String> coverUrls,
            List<PageTask> pages,
            int maxConcurrency,
            int throttleKbps,
            int maxRetries,
            int retryBaseDelaySec
        ) {
            this.galleryId = galleryId;
            this.title = title;
            this.format = format;
            this.coverExt = coverExt;
            this.coverUrls = coverUrls;
            this.pages = pages;
            this.maxConcurrency = maxConcurrency;
            this.throttleKbps = throttleKbps;
            this.maxRetries = maxRetries;
            this.retryBaseDelaySec = retryBaseDelaySec;
        }
    }

    private static final class DownloadJob {
        final JobSpec spec;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile String status = "queued";
        volatile int completedPages = 0;
        volatile long speedBps = 0L;
        volatile int retryCount = 0;
        volatile Long nextRetryAt = null;
        volatile String outputPath = null;
        volatile String error = null;
        volatile ScheduledFuture<?> retryFuture = null;

        DownloadJob(JobSpec spec) {
            this.spec = spec;
        }

        JSObject toProgressJson() {
            JSObject obj = new JSObject();
            obj.put("galleryId", spec.galleryId);
            obj.put("title", spec.title);
            obj.put("totalPages", spec.pages.size());
            obj.put("completedPages", completedPages);
            obj.put("status", status);
            obj.put("format", spec.format);
            obj.put("speedBps", speedBps);
            obj.put("retryCount", retryCount);
            obj.put("maxRetries", spec.maxRetries);
            if (nextRetryAt != null) {
                obj.put("nextRetryAt", nextRetryAt.longValue());
            }
            if (outputPath != null) {
                obj.put("outputPath", outputPath);
            }
            if (error != null) {
                obj.put("error", error);
            }
            return obj;
        }
    }

    private final ConcurrentHashMap<Integer, DownloadJob> jobs = new ConcurrentHashMap<>();
    private final Deque<Integer> pendingQueue = new ArrayDeque<>();
    private final Set<Integer> runningIds = ConcurrentHashMap.newKeySet();
    private final ExecutorService jobExecutor = Executors.newFixedThreadPool(MAX_JOB_CONCURRENCY);
    private final ExecutorService pageExecutor = Executors.newFixedThreadPool(MAX_JOB_CONCURRENCY * PAGE_CONCURRENCY);
    private final ScheduledExecutorService retryScheduler = Executors.newSingleThreadScheduledExecutor();
    private final Object queueLock = new Object();
    private final Object throttleLock = new Object();
    private long nextThrottleSlotMs = 0L;
    private volatile int configuredMaxConcurrency = 2;
    private volatile int configuredThrottleKbps = 0;

    private File getDownloadsRoot() {
        File dir = new File(getContext().getFilesDir(), "nh_downloads");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private void emitProgress(DownloadJob job) {
        notifyListeners("downloadProgress", job.toProgressJson());
    }

    @PluginMethod
    public void startDownload(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        if (galleryId <= 0) {
            call.reject("Invalid galleryId");
            return;
        }
        String title = call.getString("title", "Gallery #" + galleryId);
        String format = "cbz".equals(call.getString("format", "cbz")) ? "cbz" : "folder";
        String coverExt = sanitizeExt(call.getString("coverExt", "jpg"));
        int maxConcurrency = Math.max(1, Math.min(MAX_JOB_CONCURRENCY, call.getInt("maxConcurrency", 2)));
        int throttleKbps = Math.max(0, call.getInt("throttleKbps", 0));
        int maxRetries = Math.max(0, Math.min(10, call.getInt("maxRetries", 3)));
        int retryBaseDelaySec = Math.max(1, Math.min(60, call.getInt("retryBaseDelaySec", 3)));

        List<String> coverUrls = readUrlArray(call.getArray("coverUrls"));
        JSArray rawPages = call.getArray("pages");
        if (rawPages == null || rawPages.length() == 0) {
            call.reject("Gallery has no pages");
            return;
        }

        List<PageTask> pages = new ArrayList<>(rawPages.length());
        for (int i = 0; i < rawPages.length(); i++) {
            JSONObject item = rawPages.optJSONObject(i);
            if (item == null) continue;
            int number = item.optInt("number", i + 1);
            String fileName = sanitizeSingleFileName(item.optString("fileName", ""), number);
            List<String> urls = readUrlArray(item.optJSONArray("urls"));
            if (!urls.isEmpty()) {
                pages.add(new PageTask(number, fileName, urls));
            }
        }
        if (pages.isEmpty()) {
            call.reject("Gallery has no valid HTTPS page URLs");
            return;
        }

        this.configuredMaxConcurrency = maxConcurrency;
        this.configuredThrottleKbps = throttleKbps;

        JobSpec spec = new JobSpec(
            galleryId,
            title,
            format,
            coverExt,
            coverUrls,
            pages,
            maxConcurrency,
            throttleKbps,
            maxRetries,
            retryBaseDelaySec
        );
        enqueueJob(spec);
        call.resolve();
    }

    private void enqueueJob(JobSpec spec) {
        DownloadJob existing = jobs.get(spec.galleryId);
        if (existing != null) {
            String st = existing.status;
            if ("queued".equals(st) || "downloading".equals(st) || "retrying".equals(st) || "packing".equals(st)) {
                return;
            }
        }
        DownloadJob job = new DownloadJob(spec);
        jobs.put(spec.galleryId, job);
        synchronized (queueLock) {
            if (!pendingQueue.contains(spec.galleryId)) {
                pendingQueue.addLast(spec.galleryId);
            }
        }
        emitProgress(job);
        pumpQueue();
    }

    private void pumpQueue() {
        List<DownloadJob> toStart = new ArrayList<>();
        synchronized (queueLock) {
            while (runningIds.size() < configuredMaxConcurrency && !pendingQueue.isEmpty()) {
                Integer nextId = pendingQueue.pollFirst();
                if (nextId == null) break;
                DownloadJob job = jobs.get(nextId);
                if (job == null || job.cancelled.get()) continue;
                if (runningIds.add(nextId)) {
                    toStart.add(job);
                }
            }
        }
        for (DownloadJob job : toStart) {
            jobExecutor.execute(() -> runJobWithCleanup(job));
        }
    }

    private void runJobWithCleanup(DownloadJob job) {
        try {
            executeJob(job);
        } finally {
            runningIds.remove(job.spec.galleryId);
            pumpQueue();
        }
    }

    private void executeJob(DownloadJob job) {
        JobSpec spec = job.spec;
        File root = getDownloadsRoot();
        File coversDir = new File(root, "covers");
        coversDir.mkdirs();
        File galleryDir = new File(root, String.valueOf(spec.galleryId));
        galleryDir.mkdirs();
        File pagesDir = new File(galleryDir, "pages");
        File tmpDir = new File(galleryDir, ".tmp");

        job.status = "downloading";
        job.completedPages = 0;
        job.error = null;
        job.nextRetryAt = null;
        emitProgress(job);

        long startedAtMs = System.currentTimeMillis();
        AtomicLong totalBytes = new AtomicLong(0L);

        try {
            if (spec.format.equals("folder")) {
                pagesDir.mkdirs();
            } else {
                deleteRecursive(tmpDir);
                tmpDir.mkdirs();
            }

            if (!spec.coverUrls.isEmpty()) {
                File coverFile = new File(coversDir, spec.galleryId + "." + spec.coverExt);
                try {
                    byte[] coverBytes = fetchWithMirrors(spec.coverUrls, job);
                    writeFileBytes(coverFile, coverBytes);
                } catch (Exception ignored) {
                    // Cover fetch is best-effort
                }
            }

            File targetStageDir = spec.format.equals("folder") ? pagesDir : tmpDir;
            List<PageTask> pages = spec.pages;
            AtomicInteger cursor = new AtomicInteger(0);
            AtomicInteger completed = new AtomicInteger(0);
            AtomicBoolean failedFlag = new AtomicBoolean(false);
            final Exception[] firstFailure = new Exception[1];

            int workerCount = Math.min(PAGE_CONCURRENCY, pages.size());
            List<java.util.concurrent.Future<?>> futures = new ArrayList<>(workerCount);
            for (int w = 0; w < workerCount; w++) {
                futures.add(
                    pageExecutor.submit(() -> {
                        while (!job.cancelled.get() && !failedFlag.get()) {
                            int idx = cursor.getAndIncrement();
                            if (idx >= pages.size()) {
                                break;
                            }
                            PageTask task = pages.get(idx);
                            try {
                                byte[] data = fetchWithMirrors(task.urls, job);
                                if (job.cancelled.get()) return;
                                writeFileBytes(new File(targetStageDir, task.fileName), data);
                                long bytes = totalBytes.addAndGet(data.length);
                                int done = completed.incrementAndGet();
                                double elapsedSec = Math.max(0.05, (System.currentTimeMillis() - startedAtMs) / 1000.0);
                                job.completedPages = done;
                                job.speedBps = Math.round(bytes / elapsedSec);
                                emitProgress(job);
                            } catch (Exception ex) {
                                if (failedFlag.compareAndSet(false, true)) {
                                    firstFailure[0] = ex;
                                }
                                return;
                            }
                        }
                    })
                );
            }

            for (java.util.concurrent.Future<?> future : futures) {
                try {
                    future.get();
                } catch (Exception ex) {
                    if (failedFlag.compareAndSet(false, true)) {
                        firstFailure[0] = ex;
                    }
                }
            }

            if (job.cancelled.get()) {
                deleteRecursive(tmpDir);
                job.status = "cancelled";
                job.speedBps = 0L;
                emitProgress(job);
                return;
            }
            if (failedFlag.get() && firstFailure[0] != null) {
                throw firstFailure[0];
            }

            File outputFile;
            if (spec.format.equals("cbz")) {
                job.status = "packing";
                job.speedBps = 0L;
                emitProgress(job);
                outputFile = new File(galleryDir, "gallery.cbz");
                long packedBytes = packStoreCbz(tmpDir, pages, outputFile, job);
                deleteRecursive(tmpDir);
                if (job.cancelled.get()) {
                    job.status = "cancelled";
                    emitProgress(job);
                    return;
                }
                if (packedBytes > 0) {
                    totalBytes.set(packedBytes);
                }
            } else {
                outputFile = pagesDir;
            }

            long finalSize = computeStorageBytes(spec.format.equals("cbz") ? outputFile : pagesDir);
            long now = System.currentTimeMillis();
            writeMetadata(galleryDir, spec, outputFile, finalSize, now);

            job.status = "completed";
            job.speedBps = 0L;
            job.outputPath = outputFile.getAbsolutePath();
            emitProgress(job);
        } catch (Exception ex) {
            deleteRecursive(tmpDir);
            if (job.cancelled.get()) {
                job.status = "cancelled";
                job.speedBps = 0L;
                emitProgress(job);
                return;
            }
            scheduleRetryOrFail(job, ex.getMessage() != null ? ex.getMessage() : "Download failed");
        }
    }

    private void scheduleRetryOrFail(DownloadJob job, String message) {
        int nextAttempt = job.retryCount + 1;
        if (nextAttempt > job.spec.maxRetries) {
            job.status = "error";
            job.speedBps = 0L;
            job.error = message;
            job.nextRetryAt = null;
            emitProgress(job);
            return;
        }

        long delayMs = (long) (job.spec.retryBaseDelaySec * Math.pow(2.0, nextAttempt - 1) * 1000L);
        job.retryCount = nextAttempt;
        job.status = "retrying";
        job.speedBps = 0L;
        job.error = message;
        job.nextRetryAt = System.currentTimeMillis() + delayMs;
        emitProgress(job);

        job.retryFuture = retryScheduler.schedule(
            () -> {
                job.retryFuture = null;
                if (job.cancelled.get()) return;
                job.status = "queued";
                job.nextRetryAt = null;
                emitProgress(job);
                synchronized (queueLock) {
                    if (!pendingQueue.contains(job.spec.galleryId)) {
                        pendingQueue.addLast(job.spec.galleryId);
                    }
                }
                pumpQueue();
            },
            delayMs,
            TimeUnit.MILLISECONDS
        );
    }

    private void applyThrottle(int bytesTransferred) {
        int kbps = configuredThrottleKbps;
        if (kbps <= 0 || bytesTransferred <= 0) return;
        long waitMs;
        synchronized (throttleLock) {
            double bytesPerSec = kbps * 1024.0;
            long costMs = Math.round((bytesTransferred / bytesPerSec) * 1000.0);
            long now = System.currentTimeMillis();
            long target = Math.max(now, nextThrottleSlotMs) + costMs;
            nextThrottleSlotMs = target;
            waitMs = Math.min(target - now, THROTTLE_MAX_WAIT_MS);
        }
        if (waitMs > 15) {
            try {
                Thread.sleep(waitMs);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private byte[] fetchWithMirrors(List<String> urls, DownloadJob job) throws IOException {
        IOException lastError = new IOException("No mirror URLs provided");
        String userAgent = HelixCloudflarePlugin.getWebViewUserAgent(getContext());
        String cookies = CookieManager.getInstance().getCookie("https://nhentai.net");

        for (String rawUrl : urls) {
            if (job.cancelled.get()) {
                throw new IOException("Cancelled");
            }
            if (rawUrl == null || !rawUrl.startsWith("https://")) {
                continue;
            }
            HttpURLConnection conn = null;
            try {
                URL url = new URL(rawUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("Referer", "https://nhentai.net/");
                conn.setRequestProperty("User-Agent", userAgent);
                if (cookies != null && !cookies.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookies);
                }
                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    try (InputStream in = new BufferedInputStream(conn.getInputStream());
                         ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[16_384];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            if (job.cancelled.get()) {
                                throw new IOException("Cancelled");
                            }
                            out.write(buf, 0, n);
                        }
                        byte[] result = out.toByteArray();
                        applyThrottle(result.length);
                        return result;
                    }
                }
                lastError = new IOException("HTTP " + code + " from " + url.getHost());
            } catch (IOException ex) {
                lastError = ex;
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }
        throw lastError;
    }

    private static long packStoreCbz(
        File stageDir,
        List<PageTask> pages,
        File targetArchive,
        DownloadJob job
    ) throws IOException {
        File tmpArchive = new File(targetArchive.getParentFile(), "gallery.cbz.tmp");
        if (tmpArchive.exists()) {
            tmpArchive.delete();
        }
        byte[] copyBuf = new byte[32_768];
        try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(tmpArchive)))) {
            zos.setMethod(ZipOutputStream.STORED);
            for (PageTask page : pages) {
                if (job.cancelled.get()) {
                    return 0L;
                }
                File pageFile = new File(stageDir, page.fileName);
                if (!pageFile.isFile()) {
                    throw new IOException("Missing staged page: " + page.fileName);
                }
                CRC32 crc = new CRC32();
                long size = 0L;
                try (InputStream in = new BufferedInputStream(new FileInputStream(pageFile))) {
                    int n;
                    while ((n = in.read(copyBuf)) != -1) {
                        crc.update(copyBuf, 0, n);
                        size += n;
                    }
                }
                ZipEntry entry = new ZipEntry(page.fileName);
                entry.setMethod(ZipEntry.STORED);
                entry.setSize(size);
                entry.setCompressedSize(size);
                entry.setCrc(crc.getValue());
                zos.putNextEntry(entry);
                try (InputStream in = new BufferedInputStream(new FileInputStream(pageFile))) {
                    int n;
                    while ((n = in.read(copyBuf)) != -1) {
                        zos.write(copyBuf, 0, n);
                    }
                }
                zos.closeEntry();
            }
        } catch (IOException ex) {
            tmpArchive.delete();
            throw ex;
        }
        if (targetArchive.exists() && !targetArchive.delete()) {
            throw new IOException("Unable to replace existing CBZ archive");
        }
        if (!tmpArchive.renameTo(targetArchive)) {
            throw new IOException("Unable to finalize CBZ archive");
        }
        return targetArchive.length();
    }

    private void writeMetadata(
        File galleryDir,
        JobSpec spec,
        File outputFile,
        long sizeBytes,
        long downloadedAt
    ) throws IOException {
        JSONObject meta = new JSONObject();
        try {
            meta.put("galleryId", spec.galleryId);
            meta.put("title", spec.title);
            meta.put("numPages", spec.pages.size());
            meta.put("format", spec.format);
            meta.put("outputPath", outputFile.getAbsolutePath());
            meta.put("coverExt", spec.coverExt);
            meta.put("downloadedAt", downloadedAt);
            meta.put("sizeBytes", sizeBytes);
        } catch (Exception ex) {
            throw new IOException("Failed to serialize metadata", ex);
        }
        writeFileBytes(new File(galleryDir, "meta.json"), meta.toString().getBytes(StandardCharsets.UTF_8));
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        DownloadJob job = jobs.get(galleryId);
        if (job != null) {
            job.cancelled.set(true);
            ScheduledFuture<?> future = job.retryFuture;
            if (future != null) {
                future.cancel(false);
                job.retryFuture = null;
            }
            synchronized (queueLock) {
                pendingQueue.remove(galleryId);
            }
            deleteRecursive(new File(new File(getDownloadsRoot(), String.valueOf(galleryId)), ".tmp"));
            job.status = "cancelled";
            job.speedBps = 0L;
            job.nextRetryAt = null;
            emitProgress(job);
        }
        call.resolve();
    }

    @PluginMethod
    public void retryDownload(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        DownloadJob previous = jobs.get(galleryId);
        if (previous != null) {
            String st = previous.status;
            if ("error".equals(st) || "cancelled".equals(st)) {
                enqueueJob(previous.spec);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void clearFinished(PluginCall call) {
        jobs.entrySet().removeIf(entry -> {
            String st = entry.getValue().status;
            return "completed".equals(st) || "error".equals(st) || "cancelled".equals(st);
        });
        JSObject result = new JSObject();
        result.put("active", activeListJson());
        call.resolve(result);
    }

    @PluginMethod
    public void removeDownload(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        if (galleryId > 0) {
            DownloadJob job = jobs.remove(galleryId);
            if (job != null) {
                job.cancelled.set(true);
                ScheduledFuture<?> future = job.retryFuture;
                if (future != null) {
                    future.cancel(false);
                }
            }
            synchronized (queueLock) {
                pendingQueue.remove(galleryId);
            }
            File root = getDownloadsRoot();
            deleteRecursive(new File(root, String.valueOf(galleryId)));
            File coversDir = new File(root, "covers");
            File[] covers = coversDir.listFiles((dir, name) -> name.startsWith(galleryId + "."));
            if (covers != null) {
                for (File cover : covers) {
                    cover.delete();
                }
            }
        }
        JSObject result = new JSObject();
        result.put("downloads", scanDownloadsJson());
        call.resolve(result);
    }

    @PluginMethod
    public void listDownloads(PluginCall call) {
        JSObject result = new JSObject();
        result.put("downloads", scanDownloadsJson());
        call.resolve(result);
    }

    @PluginMethod
    public void getActive(PluginCall call) {
        JSObject result = new JSObject();
        result.put("active", activeListJson());
        call.resolve(result);
    }

    @PluginMethod
    public void listOfflinePages(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        JSArray pages = new JSArray();
        for (String url : collectOfflinePageUrls(galleryId)) {
            pages.put(url);
        }
        JSObject result = new JSObject();
        result.put("pages", pages);
        call.resolve(result);
    }

    @PluginMethod
    public void openOfflineGallery(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        JSObject gallery = buildOfflineGallery(galleryId);
        JSObject result = new JSObject();
        result.put("gallery", gallery != null ? gallery : JSONObject.NULL);
        call.resolve(result);
    }

    @PluginMethod
    public void openFolder(PluginCall call) {
        int galleryId = call.getInt("galleryId", 0);
        if (galleryId > 0) {
            File cbzFile = new File(new File(getDownloadsRoot(), String.valueOf(galleryId)), "gallery.cbz");
            if (cbzFile.isFile()) {
                Activity activity = getActivity();
                if (activity != null) {
                    Uri shareUri = FileProvider.getUriForFile(
                        activity,
                        activity.getPackageName() + ".fileprovider",
                        cbzFile
                    );
                    Intent intent = new Intent(Intent.ACTION_SEND);
                    intent.setType("application/vnd.comicbook+zip");
                    intent.putExtra(Intent.EXTRA_STREAM, shareUri);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(intent, cbzFile.getName());
                    activity.runOnUiThread(() -> {
                        try {
                            activity.startActivity(chooser);
                        } catch (Exception ignored) {
                            // No compatible target installed
                        }
                    });
                }
            }
        }
        call.resolve();
    }

    private JSArray activeListJson() {
        JSArray list = new JSArray();
        for (DownloadJob job : jobs.values()) {
            list.put(job.toProgressJson());
        }
        return list;
    }

    private JSArray scanDownloadsJson() {
        List<JSObject> records = new ArrayList<>();
        File root = getDownloadsRoot();
        File coversDir = new File(root, "covers");
        File[] dirs = root.listFiles();
        if (dirs != null) {
            for (File dir : dirs) {
                if (!dir.isDirectory() || "covers".equals(dir.getName())) continue;
                File metaFile = new File(dir, "meta.json");
                if (!metaFile.isFile()) continue;
                try {
                    JSONObject raw = new JSONObject(readTextFile(metaFile));
                    int galleryId = raw.optInt("galleryId", 0);
                    if (galleryId <= 0) continue;
                    String format = raw.optString("format", "folder");
                    File expectedTarget = "cbz".equals(format)
                        ? new File(dir, "gallery.cbz")
                        : new File(dir, "pages");
                    if (!expectedTarget.exists()) continue;

                    JSObject rec = new JSObject();
                    rec.put("galleryId", galleryId);
                    rec.put("title", raw.optString("title", "Gallery #" + galleryId));
                    rec.put("numPages", raw.optInt("numPages", 0));
                    rec.put("format", format);
                    rec.put("outputPath", expectedTarget.getAbsolutePath());
                    String coverUrl = findCoverOfflineUrl(coversDir, galleryId);
                    rec.put("coverPath", coverUrl != null ? coverUrl : "");
                    rec.put("downloadedAt", raw.optLong("downloadedAt", metaFile.lastModified()));
                    rec.put("sizeBytes", raw.optLong("sizeBytes", computeStorageBytes(expectedTarget)));
                    records.add(rec);
                } catch (Exception ignored) {
                    // Skip unreadable metadata
                }
            }
        }
        Collections.sort(
            records,
            (a, b) -> Long.compare(b.optLong("downloadedAt", 0L), a.optLong("downloadedAt", 0L))
        );
        JSArray arr = new JSArray();
        for (JSObject rec : records) {
            arr.put(rec);
        }
        return arr;
    }

    private List<String> collectOfflinePageUrls(int galleryId) {
        List<String> urls = new ArrayList<>();
        if (galleryId <= 0) return urls;
        File galleryDir = new File(getDownloadsRoot(), String.valueOf(galleryId));
        File cbzFile = new File(galleryDir, "gallery.cbz");
        if (cbzFile.isFile()) {
            List<String> entries = new ArrayList<>();
            try (ZipFile zip = new ZipFile(cbzFile)) {
                Enumeration<? extends ZipEntry> en = zip.entries();
                while (en.hasMoreElements()) {
                    ZipEntry entry = en.nextElement();
                    if (!entry.isDirectory() && isImageFileName(entry.getName())) {
                        entries.add(entry.getName());
                    }
                }
            } catch (IOException ignored) {
                return urls;
            }
            Collections.sort(entries, naturalComparator());
            for (String entry : entries) {
                urls.add(OFFLINE_ORIGIN_PREFIX + "/cbz/" + galleryId + "/" + encodeSegment(entry));
            }
            return urls;
        }

        File pagesDir = new File(galleryDir, "pages");
        if (pagesDir.isDirectory()) {
            File[] files = pagesDir.listFiles((d, name) -> isImageFileName(name));
            if (files != null) {
                List<String> names = new ArrayList<>(files.length);
                for (File f : files) {
                    names.add(f.getName());
                }
                Collections.sort(names, naturalComparator());
                for (String name : names) {
                    urls.add(OFFLINE_ORIGIN_PREFIX + "/page/" + galleryId + "/" + encodeSegment(name));
                }
            }
        }
        return urls;
    }

    private JSObject buildOfflineGallery(int galleryId) {
        if (galleryId <= 0) return null;
        File root = getDownloadsRoot();
        File galleryDir = new File(root, String.valueOf(galleryId));
        File metaFile = new File(galleryDir, "meta.json");
        if (!metaFile.isFile()) return null;

        List<String> pageUrls = collectOfflinePageUrls(galleryId);
        if (pageUrls.isEmpty()) return null;

        try {
            JSONObject meta = new JSONObject(readTextFile(metaFile));
            String titleText = meta.optString("title", "Gallery #" + galleryId);
            String format = meta.optString("format", "folder");
            long downloadedAt = meta.optLong("downloadedAt", metaFile.lastModified());
            String coverUrl = findCoverOfflineUrl(new File(root, "covers"), galleryId);
            if (coverUrl == null) {
                coverUrl = pageUrls.get(0);
            }

            JSObject titleObj = new JSObject();
            titleObj.put("english", titleText);
            titleObj.put("japanese", JSONObject.NULL);
            titleObj.put("pretty", titleText);

            JSObject coverObj = new JSObject();
            coverObj.put("path", coverUrl);
            coverObj.put("width", 350);
            coverObj.put("height", 500);

            JSObject thumbObj = new JSObject();
            thumbObj.put("path", coverUrl);
            thumbObj.put("width", 250);
            thumbObj.put("height", 350);

            JSArray pagesArr = new JSArray();
            for (int i = 0; i < pageUrls.size(); i++) {
                String url = pageUrls.get(i);
                JSObject p = new JSObject();
                p.put("number", i + 1);
                p.put("path", url);
                p.put("width", 1200);
                p.put("height", 1700);
                p.put("thumbnail", url);
                p.put("thumbnail_width", 250);
                p.put("thumbnail_height", 350);
                p.put("imageUrl", url);
                p.put("thumbUrl", url);
                pagesArr.put(p);
            }

            JSObject detail = new JSObject();
            detail.put("id", galleryId);
            detail.put("media_id", String.valueOf(galleryId));
            detail.put("title", titleObj);
            detail.put("cover", coverObj);
            detail.put("thumbnail", thumbObj);
            detail.put("scanlator", "cbz".equals(format) ? "Offline CBZ" : "Offline Folder");
            detail.put("upload_date", downloadedAt / 1000L);
            detail.put("tags", new JSArray());
            detail.put("num_pages", pageUrls.size());
            detail.put("num_favorites", 0);
            detail.put("pages", pagesArr);
            detail.put("coverUrl", coverUrl);
            detail.put("thumbnailUrl", coverUrl);
            return detail;
        } catch (Exception ex) {
            return null;
        }
    }

    private static String findCoverOfflineUrl(File coversDir, int galleryId) {
        if (!coversDir.isDirectory()) return null;
        File[] matches = coversDir.listFiles((dir, name) -> name.startsWith(galleryId + "."));
        if (matches != null && matches.length > 0 && matches[0].isFile()) {
            return OFFLINE_ORIGIN_PREFIX + "/cover/" + galleryId;
        }
        return null;
    }

    private static List<String> readUrlArray(JSArray array) {
        List<String> urls = new ArrayList<>();
        if (array == null) return urls;
        for (int i = 0; i < array.length(); i++) {
            String u = array.optString(i, "");
            if (u.startsWith("https://")) {
                urls.add(u);
            }
        }
        return urls;
    }

    private static List<String> readUrlArray(JSONArray array) {
        List<String> urls = new ArrayList<>();
        if (array == null) return urls;
        for (int i = 0; i < array.length(); i++) {
            String u = array.optString(i, "");
            if (u.startsWith("https://")) {
                urls.add(u);
            }
        }
        return urls;
    }

    private static String sanitizeExt(String ext) {
        if (ext == null) return "jpg";
        String clean = ext.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
        return clean.isEmpty() ? "jpg" : clean;
    }

    private static String sanitizeSingleFileName(String candidate, int pageNum) {
        if (
            candidate != null &&
            !candidate.isEmpty() &&
            !candidate.contains("/") &&
            !candidate.contains("\\") &&
            !candidate.contains("..") &&
            isImageFileName(candidate)
        ) {
            return candidate;
        }
        return String.format(Locale.ROOT, "%03d.jpg", pageNum);
    }

    private static boolean isImageFileName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return (
            lower.endsWith(".webp") ||
            lower.endsWith(".jpg") ||
            lower.endsWith(".jpeg") ||
            lower.endsWith(".png") ||
            lower.endsWith(".gif") ||
            lower.endsWith(".avif")
        );
    }

    private static String encodeSegment(String segment) {
        return Uri.encode(segment, "/");
    }

    private static Comparator<String> naturalComparator() {
        return (a, b) -> {
            Matcher ma = NUMBER_SPLIT.matcher(a.toLowerCase(Locale.ROOT));
            Matcher mb = NUMBER_SPLIT.matcher(b.toLowerCase(Locale.ROOT));
            while (ma.find() && mb.find()) {
                String pa = ma.group();
                String pb = mb.group();
                boolean na = !pa.isEmpty() && Character.isDigit(pa.charAt(0));
                boolean nb = !pb.isEmpty() && Character.isDigit(pb.charAt(0));
                int cmp;
                if (na && nb) {
                    cmp = Integer.compare(safeParseInt(pa), safeParseInt(pb));
                } else {
                    cmp = pa.compareTo(pb);
                }
                if (cmp != 0) return cmp;
            }
            return Integer.compare(a.length(), b.length());
        };
    }

    private static int safeParseInt(String digits) {
        try {
            return Integer.parseInt(digits);
        } catch (NumberFormatException ex) {
            return Integer.MAX_VALUE;
        }
    }

    private static long computeStorageBytes(File target) {
        if (target == null || !target.exists()) return 0L;
        if (target.isFile()) return target.length();
        long sum = 0L;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                sum += computeStorageBytes(child);
            }
        }
        return sum;
    }

    private static void writeFileBytes(File file, byte[] bytes) throws IOException {
        File parent = file.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(bytes);
        }
    }

    private static String readTextFile(File file) throws IOException {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursive(child);
            }
        }
        target.delete();
    }
}
