package com.pjsk.b30card;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.TextUtils;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

@CapacitorPlugin(name = "SekaiHttp")
public class SekaiHttpPlugin extends Plugin {

    private static final int CONNECT_TIMEOUT_MS = 30000;
    private static final int READ_TIMEOUT_MS = 120000;
    private static final Set<String> COOKIE_ATTRIBUTES = new HashSet<>(Arrays.asList(
            "expires", "path", "domain", "secure", "httponly", "samesite",
            "max-age", "priority", "partitioned", "comment", "version"
    ));

    @PluginMethod
    public void request(PluginCall call) {
        final String method = call.getString("method", "GET");
        final String url = call.getString("url");
        final JSObject headers = call.getObject("headers", new JSObject());
        final String body = call.getString("body");

        if (url == null || url.isEmpty()) {
            call.reject("missing url");
            return;
        }

        call.setKeepAlive(true);
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                final byte[] requestBody = body == null || body.isEmpty()
                        ? null
                        : Base64.decode(body, Base64.DEFAULT);

                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod(method.toUpperCase());
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setUseCaches(false);
                connection.setInstanceFollowRedirects(true);

                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    String value = headers.getString(key);
                    if (key == null || value == null) continue;
                    connection.setRequestProperty(key, value);
                }

                if (requestBody != null) {
                    connection.setDoOutput(true);
                    connection.setFixedLengthStreamingMode(requestBody.length);
                    try (OutputStream out = connection.getOutputStream()) {
                        out.write(requestBody);
                    }
                }

                final int status = connection.getResponseCode();
                final JSObject responseHeaders = new JSObject();
                for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                    if (entry.getKey() == null || entry.getValue() == null) continue;
                    String separator = "Set-Cookie".equalsIgnoreCase(entry.getKey()) ? "; " : ", ";
                    responseHeaders.put(entry.getKey(), TextUtils.join(separator, entry.getValue()));
                }

                InputStream stream = status >= 400
                        ? connection.getErrorStream()
                        : connection.getInputStream();
                byte[] responseBody = stream == null
                        ? new byte[0]
                        : readAll(stream);
                if (stream != null) stream.close();

                String contentEncoding = connection.getContentEncoding();
                if (contentEncoding != null && responseBody.length > 0) {
                    String lower = contentEncoding.toLowerCase();
                    if (lower.contains("gzip")) {
                        responseBody = readAll(new GZIPInputStream(new ByteArrayInputStream(responseBody)));
                    } else if (lower.contains("deflate")) {
                        responseBody = readAll(new InflaterInputStream(new ByteArrayInputStream(responseBody)));
                    }
                }

                JSObject result = new JSObject();
                result.put("status", status);
                result.put("headers", responseHeaders);
                result.put("body", Base64.encodeToString(responseBody, Base64.NO_WRAP));
                result.put("url", connection.getURL().toString());
                call.resolve(result);
            } catch (Exception error) {
                call.reject("HTTP request failed: " + error.getClass().getSimpleName()
                        + (error.getMessage() == null ? "" : ": " + error.getMessage()));
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "SekaiHttpRequest").start();
    }

    @PluginMethod
    public void saveImage(PluginCall call) {
        final String base64 = call.getString("base64");
        final String requestedName = call.getString("filename", "pjsk_b30.png");
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("activity is not available");
            return;
        }
        if (base64 == null || base64.isEmpty()) {
            call.reject("missing image data");
            return;
        }

        call.setKeepAlive(true);
        new Thread(() -> {
            try {
                byte[] imageBytes = Base64.decode(base64, Base64.DEFAULT);
                String filename = requestedName == null ? "pjsk_b30.png" : requestedName;
                filename = filename.replaceAll("[\\/:*?\"<>|]", "_");
                if (!filename.toLowerCase().endsWith(".png")) filename += ".png";

                String uriString;
                String savedPath;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, filename);
                    values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                    values.put(
                        MediaStore.Images.Media.RELATIVE_PATH,
                        Environment.DIRECTORY_PICTURES + "/PJSK B30"
                    );
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);
                    Uri uri = activity.getContentResolver().insert(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        values
                    );
                    if (uri == null) throw new IOException("MediaStore insert returned null");
                    OutputStream out = activity.getContentResolver().openOutputStream(uri);
                    if (out == null) throw new IOException("MediaStore output stream is null");
                    try {
                        out.write(imageBytes);
                        out.flush();
                    } finally {
                        out.close();
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Images.Media.IS_PENDING, 0);
                    activity.getContentResolver().update(uri, done, null, null);
                    uriString = uri.toString();
                    savedPath = Environment.DIRECTORY_PICTURES + "/PJSK B30/" + filename;
                } else {
                    boolean canWritePublic =
                        Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                        activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
                            PackageManager.PERMISSION_GRANTED;
                    File dir;
                    if (canWritePublic) {
                        dir = new File(
                            Environment.getExternalStoragePublicDirectory(
                                Environment.DIRECTORY_PICTURES
                            ),
                            "PJSK B30"
                        );
                    } else {
                        dir = new File(
                            activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES),
                            "PJSK B30"
                        );
                    }
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new IOException("Cannot create image directory");
                    }
                    File file = new File(dir, filename);
                    try (FileOutputStream out = new FileOutputStream(file)) {
                        out.write(imageBytes);
                    }
                    savedPath = file.getAbsolutePath();
                    uriString = file.toURI().toString();
                }

                JSObject result = new JSObject();
                result.put("uri", uriString);
                result.put("path", savedPath);
                result.put("filename", filename);
                call.resolve(result);
            } catch (Exception error) {
                call.reject(
                    "save image failed: " + error.getClass().getSimpleName() +
                        (error.getMessage() == null ? "" : ": " + error.getMessage())
                );
            }
        }, "SekaiSaveImage").start();
    }

    @PluginMethod
    public void showCaptcha(PluginCall call) {
        final String url = call.getString("url");
        final String cookie = call.getString("cookie", "");
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("activity is not available");
            return;
        }
        if (url == null || url.isEmpty()) {
            call.reject("missing captcha url");
            return;
        }

        call.setKeepAlive(true);
        activity.runOnUiThread(() -> {
            final AtomicBoolean finished = new AtomicBoolean(false);
            final AlertDialog[] dialogHolder = new AlertDialog[1];
            final WebView webView = new WebView(activity);
            webView.setLayoutParams(new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            ));

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setLoadWithOverviewMode(true);
            settings.setUseWideViewPort(true);
            settings.setSupportZoom(true);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                cookieManager.setAcceptThirdPartyCookies(webView, true);
            }
            applyCookieHeader(cookieManager, url, cookie);

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return handleCaptchaUri(call, dialogHolder, finished, request.getUrl());
                }

                @Override
                @SuppressWarnings("deprecation")
                public boolean shouldOverrideUrlLoading(WebView view, String targetUrl) {
                    return handleCaptchaUri(call, dialogHolder, finished, Uri.parse(targetUrl));
                }

                @Override
                public void onPageStarted(WebView view, String url, Bitmap favicon) {
                    // Defensive fallback for WebView versions that do not call
                    // shouldOverrideUrlLoading for a custom-scheme navigation.
                    if (url != null && url.startsWith("myapp://")) {
                        handleCaptchaUri(call, dialogHolder, finished, Uri.parse(url));
                    }
                }
            });

            FrameLayout container = new FrameLayout(activity);
            container.addView(webView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            ));
            int screenHeight = activity.getResources().getDisplayMetrics().heightPixels;
            container.setMinimumHeight((int) (screenHeight * 0.68f));

            AlertDialog dialog = new AlertDialog.Builder(activity)
                    .setTitle("人机验证")
                    .setView(container)
                    .setNegativeButton("取消", (d, which) -> {
                        if (finished.compareAndSet(false, true)) {
                            call.reject("人机验证已取消");
                        }
                    })
                    .setOnCancelListener(d -> {
                        if (finished.compareAndSet(false, true)) {
                            call.reject("人机验证已取消");
                        }
                    })
                    .create();
            dialog.setOnDismissListener(d -> webView.destroy());
            dialogHolder[0] = dialog;
            dialog.show();
            webView.loadUrl(url);
        });
    }

    private boolean handleCaptchaUri(PluginCall call, AlertDialog[] dialogHolder,
                                     AtomicBoolean finished, Uri uri) {
        if (uri == null || !"myapp".equals(uri.getScheme())) return false;
        if (!finished.compareAndSet(false, true)) return true;

        String token = uri.getQueryParameter("token");
        String error = uri.getQueryParameter("error");
        if (token != null && !token.isEmpty()) {
            JSObject result = new JSObject();
            result.put("token", token);
            call.resolve(result);
        } else if (error != null && !error.isEmpty()) {
            call.reject("Captcha failed: " + error);
        } else {
            call.reject("Captcha failed");
        }

        AlertDialog dialog = dialogHolder[0];
        if (dialog != null) dialog.dismiss();
        return true;
    }

    private void applyCookieHeader(CookieManager cookieManager, String url, String cookieHeader) {
        if (cookieHeader == null || cookieHeader.isEmpty()) return;
        String[] parts = cookieHeader.split(";");
        for (String rawPart : parts) {
            String part = rawPart.trim();
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            String name = part.substring(0, eq).trim().toLowerCase();
            if (COOKIE_ATTRIBUTES.contains(name)) continue;
            cookieManager.setCookie(url, part);
        }
        cookieManager.flush();
    }

    private byte[] readAll(InputStream stream) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int read;
        while ((read = stream.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }
}
