package com.helixorigin.nhreader;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Serves offline downloaded covers, folder pages, and CBZ archive entries over
 * the app's own HTTPS origin (`/__nh_offline__/...`) with zero disk
 * extraction and strict root confinement under `filesDir/nh_downloads`.
 */
public class HelixOfflineWebViewClient extends BridgeWebViewClient {

    public static final String OFFLINE_PREFIX = "/__nh_offline__/";

    private final Bridge capacitorBridge;
    private final File downloadsRoot;

    public HelixOfflineWebViewClient(Bridge bridge, Context context) {
        super(bridge);
        this.capacitorBridge = bridge;
        this.downloadsRoot = new File(context.getFilesDir(), "nh_downloads");
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request != null ? request.getUrl() : null;
        if (uri != null && isOfflineSubresourceRequest(request, uri)) {
            return handleOfflineRequest(uri);
        }
        return super.shouldInterceptRequest(view, request);
    }

    private boolean isOfflineSubresourceRequest(WebResourceRequest request, Uri uri) {
        if (request.isForMainFrame()) {
            return false;
        }
        String path = uri.getPath();
        if (path == null || !path.startsWith(OFFLINE_PREFIX)) {
            return false;
        }
        String localUrl = capacitorBridge.getLocalUrl();
        if (localUrl == null || uri.getScheme() == null || uri.getHost() == null) {
            return false;
        }
        Uri appOrigin = Uri.parse(localUrl);
        return (
            uri.getScheme().equalsIgnoreCase(appOrigin.getScheme()) &&
            uri.getHost().equalsIgnoreCase(appOrigin.getHost()) &&
            effectivePort(uri) == effectivePort(appOrigin)
        );
    }

    private static int effectivePort(Uri uri) {
        int port = uri.getPort();
        if (port != -1) {
            return port;
        }
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    private WebResourceResponse handleOfflineRequest(Uri uri) {
        String rel = uri.getPath().substring(OFFLINE_PREFIX.length());
        int firstSlash = rel.indexOf('/');
        if (firstSlash <= 0) {
            return errorResponse(400, "Bad Request");
        }
        String kind = rel.substring(0, firstSlash);
        String rest = rel.substring(firstSlash + 1);

        try {
            if ("cover".equals(kind)) {
                return serveCover(rest);
            }
            if ("page".equals(kind)) {
                int split = rest.indexOf('/');
                if (split <= 0 || split == rest.length() - 1) {
                    return errorResponse(400, "Bad Request");
                }
                return serveFolderPage(rest.substring(0, split), rest.substring(split + 1));
            }
            if ("cbz".equals(kind)) {
                int split = rest.indexOf('/');
                if (split <= 0 || split == rest.length() - 1) {
                    return errorResponse(400, "Bad Request");
                }
                return serveCbzEntry(rest.substring(0, split), rest.substring(split + 1));
            }
            return errorResponse(404, "Not Found");
        } catch (IOException ex) {
            return errorResponse(500, "Internal Server Error");
        }
    }

    private WebResourceResponse serveCover(String galleryId) throws IOException {
        if (!isDigitsOnly(galleryId)) {
            return errorResponse(403, "Forbidden");
        }
        File coversDir = new File(downloadsRoot, "covers");
        if (!coversDir.isDirectory()) {
            return errorResponse(404, "Not Found");
        }
        String canonicalRoot = coversDir.getCanonicalPath() + File.separator;
        File[] matches = coversDir.listFiles((dir, name) -> name.startsWith(galleryId + "."));
        if (matches == null || matches.length == 0) {
            return errorResponse(404, "Not Found");
        }
        File coverFile = matches[0];
        if (!coverFile.getCanonicalPath().startsWith(canonicalRoot) || !coverFile.isFile()) {
            return errorResponse(403, "Forbidden");
        }
        return fileResponse(coverFile);
    }

    private WebResourceResponse serveFolderPage(String galleryId, String fileName) throws IOException {
        if (!isDigitsOnly(galleryId) || !isSafeSingleSegment(fileName)) {
            return errorResponse(403, "Forbidden");
        }
        File pagesDir = new File(new File(downloadsRoot, galleryId), "pages");
        File target = new File(pagesDir, fileName);
        String canonicalRoot = pagesDir.getCanonicalPath() + File.separator;
        if (!target.getCanonicalPath().startsWith(canonicalRoot) || !target.isFile()) {
            return errorResponse(404, "Not Found");
        }
        return fileResponse(target);
    }

    private WebResourceResponse serveCbzEntry(String galleryId, String entryName) throws IOException {
        if (!isDigitsOnly(galleryId) || !isSafeArchiveEntry(entryName)) {
            return errorResponse(403, "Forbidden");
        }
        File galleryDir = new File(downloadsRoot, galleryId);
        File archive = new File(galleryDir, "gallery.cbz");
        String canonicalRoot = galleryDir.getCanonicalPath() + File.separator;
        if (!archive.getCanonicalPath().startsWith(canonicalRoot) || !archive.isFile()) {
            return errorResponse(404, "Not Found");
        }
        ZipFile zipFile = new ZipFile(archive);
        try {
            ZipEntry entry = zipFile.getEntry(entryName);
            if (entry == null || entry.isDirectory()) {
                zipFile.close();
                return errorResponse(404, "Not Found");
            }
            InputStream raw = zipFile.getInputStream(entry);
            InputStream wrapped = new FilterInputStream(raw) {
                @Override
                public void close() throws IOException {
                    try {
                        super.close();
                    } finally {
                        zipFile.close();
                    }
                }
            };
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "private, max-age=3600");
            if (entry.getSize() >= 0) {
                headers.put("Content-Length", String.valueOf(entry.getSize()));
            }
            return new WebResourceResponse(
                mimeTypeForName(entryName),
                null,
                200,
                "OK",
                headers,
                wrapped
            );
        } catch (IOException ex) {
            zipFile.close();
            throw ex;
        }
    }

    private WebResourceResponse fileResponse(File file) throws IOException {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "private, max-age=3600");
        headers.put("Content-Length", String.valueOf(file.length()));
        return new WebResourceResponse(
            mimeTypeForName(file.getName()),
            null,
            200,
            "OK",
            headers,
            new FileInputStream(file)
        );
    }

    private static WebResourceResponse errorResponse(int status, String reason) {
        return new WebResourceResponse(
            "text/plain",
            "utf-8",
            status,
            reason,
            new HashMap<>(),
            new ByteArrayInputStream(new byte[0])
        );
    }

    private static boolean isDigitsOnly(String value) {
        if (value == null || value.isEmpty()) {
            return false;
        }
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < '0' || c > '9') {
                return false;
            }
        }
        return true;
    }

    private static boolean isSafeSingleSegment(String value) {
        if (value == null || value.isEmpty()) {
            return false;
        }
        return (
            !value.contains("/") &&
            !value.contains("\\") &&
            !value.equals(".") &&
            !value.equals("..") &&
            !value.contains("\u0000")
        );
    }

    private static boolean isSafeArchiveEntry(String value) {
        if (value == null || value.isEmpty()) {
            return false;
        }
        if (value.startsWith("/") || value.contains("\\") || value.contains("\u0000")) {
            return false;
        }
        for (String part : value.split("/")) {
            if ("..".equals(part) || ".".equals(part)) {
                return false;
            }
        }
        return true;
    }

    private static String mimeTypeForName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".avif")) return "image/avif";
        return "image/jpeg";
    }
}
