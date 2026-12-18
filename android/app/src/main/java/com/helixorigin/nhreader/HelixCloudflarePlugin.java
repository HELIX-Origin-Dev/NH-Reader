package com.helixorigin.nhreader;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Interactive Cloudflare verification modal using Android's system WebView
 * and CookieManager so CapacitorHttp and HelixDownloads share the exact
 * verified User-Agent and cf_clearance session cookies.
 */
@CapacitorPlugin(name = "HelixCloudflare")
public class HelixCloudflarePlugin extends Plugin {

    private static final String TARGET_ORIGIN = "https://nhentai.net/";
    private static final String CF_MARKER = "cf_clearance=";

    public static String getWebViewUserAgent(Context context) {
        try {
            return WebSettings.getDefaultUserAgent(context);
        } catch (Exception ex) {
            return "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36";
        }
    }

    public static String getCookieHeader() {
        CookieManager manager = CookieManager.getInstance();
        String raw = manager.getCookie(TARGET_ORIGIN);
        return raw != null ? raw : "";
    }

    private static boolean hasClearanceCookie(String cookieHeader) {
        return cookieHeader != null && cookieHeader.contains(CF_MARKER);
    }

    private static boolean isAllowedVerifyUrl(String raw) {
        if (raw == null || raw.isEmpty()) {
            return false;
        }
        Uri uri = Uri.parse(raw);
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }
        String host = uri.getHost();
        if (host == null) {
            return false;
        }
        String lower = host.toLowerCase(Locale.ROOT);
        return "nhentai.net".equals(lower) || lower.endsWith(".nhentai.net");
    }

    @PluginMethod
    public void getSessionInfo(PluginCall call) {
        String ua = getWebViewUserAgent(getContext());
        String cookieHeader = getCookieHeader();
        JSObject result = new JSObject();
        result.put("userAgent", ua);
        result.put("cookieHeader", cookieHeader);
        result.put("hasClearance", hasClearanceCookie(cookieHeader));
        call.resolve(result);
    }

    @PluginMethod
    public void verify(PluginCall call) {
        String requestedUrl = call.getString("url", TARGET_ORIGIN);
        final String targetUrl = isAllowedVerifyUrl(requestedUrl) ? requestedUrl : TARGET_ORIGIN;
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable");
            return;
        }

        final String ua = getWebViewUserAgent(getContext());
        final AtomicBoolean settled = new AtomicBoolean(false);
        final Handler mainHandler = new Handler(Looper.getMainLooper());

        activity.runOnUiThread(() -> {
            Dialog dialog = new Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
            Window window = dialog.getWindow();
            if (window != null) {
                window.setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
            }

            LinearLayout root = new LinearLayout(activity);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.parseColor("#090B12"));
            root.setFitsSystemWindows(true);

            LinearLayout header = new LinearLayout(activity);
            header.setOrientation(LinearLayout.HORIZONTAL);
            header.setGravity(Gravity.CENTER_VERTICAL);
            header.setBackgroundColor(Color.parseColor("#131627"));
            int padH = dp(activity, 12);
            int padV = dp(activity, 8);
            header.setPadding(padH, padV, padH, padV);

            TextView titleView = new TextView(activity);
            titleView.setText("Cloudflare Verification");
            titleView.setTextColor(Color.parseColor("#F1F5F9"));
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1.0f
            );
            header.addView(titleView, titleParams);

            Button doneBtn = new Button(activity);
            doneBtn.setText("Done");
            doneBtn.setAllCaps(false);
            doneBtn.setTextColor(Color.parseColor("#090B12"));
            doneBtn.setBackgroundColor(Color.parseColor("#38BDF8"));
            LinearLayout.LayoutParams doneParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(activity, 40)
            );
            doneParams.setMarginEnd(dp(activity, 8));
            header.addView(doneBtn, doneParams);

            Button cancelBtn = new Button(activity);
            cancelBtn.setText("Cancel");
            cancelBtn.setAllCaps(false);
            cancelBtn.setTextColor(Color.parseColor("#F1F5F9"));
            cancelBtn.setBackgroundColor(Color.parseColor("#242942"));
            LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(activity, 40)
            );
            header.addView(cancelBtn, cancelParams);

            WebView webView = new WebView(activity);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setUserAgentString(ua);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);

            CookieManager cookies = CookieManager.getInstance();
            cookies.setAcceptCookie(true);
            cookies.setAcceptThirdPartyCookies(webView, true);

            final AtomicBoolean cleanPageLoaded = new AtomicBoolean(false);
            final java.util.function.Consumer<Boolean> resolveWith = verified -> {
                if (!settled.compareAndSet(false, true)) {
                    return;
                }
                cookies.flush();
                String latestCookies = getCookieHeader();
                boolean hasClearance = hasClearanceCookie(latestCookies);
                JSObject payload = new JSObject();
                payload.put("verified", Boolean.TRUE.equals(verified));
                payload.put("userAgent", ua);
                payload.put("cookieHeader", latestCookies);
                payload.put("hasClearance", hasClearance);
                try {
                    webView.stopLoading();
                    webView.destroy();
                } catch (Exception ignored) {
                    // Best-effort cleanup
                }
                if (dialog.isShowing()) {
                    dialog.dismiss();
                }
                call.resolve(payload);
            };

            webView.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        Uri url = request != null ? request.getUrl() : null;
                        return url == null || !"https".equalsIgnoreCase(url.getScheme());
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        super.onPageFinished(view, url);
                        cookies.flush();
                        String title = view.getTitle();
                        String lowerTitle = title != null ? title.toLowerCase(Locale.ROOT) : "";
                        boolean challengePage =
                            lowerTitle.contains("just a moment") ||
                            lowerTitle.contains("attention required");
                        String currentCookies = getCookieHeader();
                        if (!challengePage && url != null && url.startsWith("https://nhentai.net")) {
                            cleanPageLoaded.set(true);
                            if (hasClearanceCookie(currentCookies)) {
                                mainHandler.postDelayed(() -> resolveWith.accept(true), 350);
                            }
                        }
                    }
                }
            );

            doneBtn.setOnClickListener(v -> {
                cookies.flush();
                resolveWith.accept(cleanPageLoaded.get() || hasClearanceCookie(getCookieHeader()));
            });
            cancelBtn.setOnClickListener(v -> resolveWith.accept(false));
            dialog.setOnCancelListener(d -> resolveWith.accept(false));
            dialog.setOnDismissListener(d -> {
                if (!settled.get()) {
                    resolveWith.accept(false);
                }
            });

            root.addView(
                header,
                new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            );
            root.addView(
                webView,
                new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1.0f
                )
            );

            dialog.setContentView(root);
            dialog.show();
            webView.loadUrl(targetUrl);
        });
    }

    private static int dp(Context context, int dp) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                dp,
                context.getResources().getDisplayMetrics()
            )
        );
    }
}
