package com.epub.editor;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.SharedPreferences;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Log;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

public class MainActivity extends BridgeActivity {
    /* ================= 用其他应用打开（.epub/.txt/.md） ================= */
    private String pendingPath;
    private String pendingName;

    /* ================= 应用内强制更新（照搬开放书库，托管在 PythonAnywhere） =================
       冷启动 GET /epub/update.json；远程 code > 本机且 force=true 时弹不可取消的门，
       只有「立即更新 / 退出应用」，返回键绕不过；下载 APK → 校验 SHA-256 → 系统安装器。
       断网 / 站点休眠 / 清单损坏 / 占位文件一律放行，绝不把离线用户锁死。 */
    private static final String UPDATE_URL = "https://soshu.pythonanywhere.com/epub/update.json";
    /* 匿名使用统计：只报随机 UUID / 版本 / 机型 / Android 版本，不碰书名、路径或书库内容。
       与开放书库共用 /or/ping 和同一张统计表，用 app=epub 区分来源；12 小时节流，失败静默。 */
    private static final String PING_URL = "https://soshu.pythonanywhere.com/or/ping";
    private static final String SUGGEST_URL = "https://soshu.pythonanywhere.com/api/suggest";
    private static final String PREF_NAME = "epub_editor";
    private static final long PING_INTERVAL_MS = 12L * 60L * 60L * 1000L;
    // 复用 Capacitor 自带 androidx FileProvider；apk_update → files/apk/（见 file_paths.xml）
    private static final String APK_URI = "content://com.epub.editor.fileprovider/apk_update/update.apk";
    /* Cloudflare R2 对 Java/xxx 默认 UA 限速（实测 300KB/s vs 浏览器 1.5MB/s）。
       所有外网请求统一伪装成浏览器 UA，避免更新包下载慢到超时。 */
    private static final String UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
            + "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    private volatile boolean updating = false;
    private boolean pendingInstall = false;
    private volatile boolean forceUpdate = false;
    private boolean gateShown = false;
    private AlertDialog gateDialog = null;
    private String fuName = "", fuNotes = "", fuUrl = "", fuSha = "", fuFallback = "";

    /* ================= L2 完整性自检 =================
       打包期由 build-integrity.mjs 把官方签名指纹与 assets 的 SHA-256 写进 Integrity.java；
       DEV 构建自动跳过。检测到篡改不闪退：先禁用 WebView 弹不可忽略警告，用户可选退出，
       或「只读继续」——注入标记挡住保存/导入/导出入口，整库备份导出保留用于救数据。 */
    private boolean integrityBad = false;
    private String integrityDetail = "";
    private boolean integrityAcknowledged = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        checkIntegrity(); // 必须在 super 之前：此时 WebView 还没加载页面
        super.onCreate(savedInstanceState);
        try {
            getBridge().getWebView().addJavascriptInterface(new SuggestBridge(), "EpubEditor");
        } catch (Exception e) {
            Log.i("EpubEditor", "suggest bridge skipped: " + e.getMessage());
        }
        handleIncoming(getIntent(), true);
        if (integrityBad) showIntegrityGate();
        checkUpdate(); // 冷启动检查：无节流，测试期每次启动都查；联网失败不阻塞
        pingUsage(); // 匿名使用统计：后台线程、静默失败，不阻塞启动
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncoming(intent, false);
    }

    @Override
    public void onResume() {
        super.onResume();
        pingUsage(); // 回到前台也报一次，12 小时节流
        restoreForceGate(); // 已被持久化的强制更新门：重启也拦得住
        checkUpdate(); // 回到前台也查一次：无节流，切回即感知新版本
        // 从「安装未知应用」设置页返回后，已授权就自动续装
        if (pendingInstall) {
            pendingInstall = false;
            if (apkFile().isFile() && canInstall()) doInstall();
        }
        // 取消系统安装器 / 权限页不能绕过更新门
        if (forceUpdate && !gateShown) showForceGate();
        if (integrityBad && integrityAcknowledged) injectReadonly();
    }

    /* ------------------------------------------------------------------ */
    /* L2 完整性                                                           */
    /* ------------------------------------------------------------------ */

    private void checkIntegrity() {
        if (!Integrity.enabled()) return;
        if (!signatureMatches()) {
            integrityBad = true;
            integrityDetail = "签名指纹与官方版本不一致";
            return;
        }
        String bad = verifyAssets();
        if (bad != null) {
            integrityBad = true;
            integrityDetail = "资源文件被修改：" + bad;
        }
    }

    private boolean signatureMatches() {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(),
                        PackageManager.GET_SIGNING_CERTIFICATES);
                SigningInfo si = pi.signingInfo;
                Signature[] sigs = (si == null) ? null : si.getApkContentsSigners();
                if (sigs == null || sigs.length == 0) return true; // 取不到就放行，避免误伤
                for (Signature s : sigs)
                    if (Integrity.SIGNATURE_SHA256.equalsIgnoreCase(hex(md.digest(s.toByteArray())))) return true;
                return false;
            }
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
            if (pi.signatures == null || pi.signatures.length == 0) return true;
            for (Signature s : pi.signatures)
                if (Integrity.SIGNATURE_SHA256.equalsIgnoreCase(hex(md.digest(s.toByteArray())))) return true;
            return false;
        } catch (Exception e) {
            Log.w("EpubEditor", "signature check skipped", e);
            return true;
        }
    }

    /** 返回被改动的 assets 路径；校验不可用或全部通过返回 null。 */
    private String verifyAssets() {
        ZipFile zip = null;
        try {
            zip = new ZipFile(getApplicationInfo().sourceDir);
            for (String item : Integrity.ASSET_HASHES.split(";")) {
                int p = item.lastIndexOf(':');
                if (p < 0) continue;
                String name = item.substring(0, p);
                String want = item.substring(p + 1);
                ZipEntry e = zip.getEntry(name);
                if (e == null) return name;
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                InputStream in = zip.getInputStream(e);
                try {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
                } finally {
                    in.close();
                }
                if (!want.equalsIgnoreCase(hex(md.digest()))) return name;
            }
        } catch (Exception e) {
            Log.w("EpubEditor", "asset check skipped", e);
            return null;
        } finally {
            if (zip != null) try { zip.close(); } catch (Exception ignored) { }
        }
        return null;
    }

    private void showIntegrityGate() {
        if (isFinishing() || gateShown) return;
        gateShown = true;
        setWebViewEnabled(false);
        String msg = "应用完整性校验未通过：" + integrityDetail
                + "。\n\n你的书库数据仍在本机，不会被清除。继续使用可能读到被第三方改过的代码。";
        AlertDialog.Builder b = new AlertDialog.Builder(this);
        b.setTitle("校验未通过");
        b.setMessage(msg);
        b.setCancelable(false);
        b.setNegativeButton("退出应用", (d, w) -> finishAffinity());
        b.setPositiveButton("只读继续", (d, w) -> {
            integrityAcknowledged = true;
            setWebViewEnabled(true);
            injectReadonly();
        });
        AlertDialog dlg = b.create();
        dlg.setCanceledOnTouchOutside(false);
        dlg.setOnKeyListener((d, keyCode, event) -> {
            if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                finishAffinity();
                return true;
            }
            return false;
        });
        dlg.show();
        gateDialog = dlg;
    }

    private void setWebViewEnabled(boolean on) {
        try {
            WebView web = getBridge().getWebView();
            if (web != null) {
                web.setEnabled(on);
                web.setClickable(on);
            }
        } catch (Exception ignored) { }
    }

    /** 页面加载有先后，延时注入 + 每次回到前台补一次，确保只读标记生效。 */
    private void injectReadonly() {
        if (!integrityAcknowledged) return;
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            try {
                WebView web = getBridge().getWebView();
                if (web != null) web.evaluateJavascript(
                        "window.__EPUB_TAMPERED__=true;document.body&&document.body.classList.add('integrity-readonly');"
                                + "window.dispatchEvent(new Event('integrity-tampered'));", null);
            } catch (Exception ignored) { }
        }, 800);
    }

    /* ------------------------------------------------------------------ */
    /* 文件关联打开                                                        */
    /* ------------------------------------------------------------------ */

    // 从「用其他应用打开」或「分享到」接收文件/文本：落到缓存，再通知前端按普通导入流程处理
    private void handleIncoming(Intent intent, boolean delay) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri uri = intent.getData();
            if (uri == null) return;
            File f = copyUriToCache(uri, displayName(uri));
            if (f != null) notifyFileOpened(f, delay);
            return;
        }
        if (Intent.ACTION_SEND.equals(action)) {
            // 优先文件流（微信/文件管理器分享的 epub/txt）
            Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream != null) {
                File f = copyUriToCache(stream, displayName(stream));
                if (f != null) notifyFileOpened(f, delay);
                return;
            }
            // 纯文本分享（浏览器/笔记 App 选中文字分享）：存成 txt 走同样导入路径
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text == null || text.trim().isEmpty()) return;
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String name = sanitizeName(subject) + ".txt";
            File dir = new File(getCacheDir(), "incoming");
            if (!dir.exists() && !dir.mkdirs()) return;
            File out = uniqueFile(dir, name);
            try (FileOutputStream os = new FileOutputStream(out)) {
                os.write(text.getBytes("UTF-8"));
            } catch (Exception e) {
                return;
            }
            notifyFileOpened(out, delay);
            return;
        }
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            java.util.ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list == null) return;
            for (Uri uri : list) {
                if (uri == null) continue;
                File f = copyUriToCache(uri, displayName(uri));
                if (f != null) notifyFileOpened(f, delay);
            }
        }
    }

    private File copyUriToCache(Uri uri, String name) {
        File dir = new File(getCacheDir(), "incoming");
        if (!dir.exists() && !dir.mkdirs()) return null;
        File out = uniqueFile(dir, name);
        try (InputStream in = getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) return null;
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        } catch (Exception e) {
            Log.w("EpubEditor", "copyUriToCache failed: " + e.getMessage());
            runOnUiThread(() -> showToast("无法读取该文件，请先在微信里点保存到手机再导入"));
            return null;
        }
        return out;
    }

    private File uniqueFile(File dir, String name) {
        File f = new File(dir, name);
        int i = 2;
        int dot = name.lastIndexOf('.');
        while (f.exists()) {
            String stem = dot > 0 ? name.substring(0, dot) : name;
            String ext = dot > 0 ? name.substring(dot) : "";
            f = new File(dir, stem + "_" + (i++) + ext);
        }
        return f;
    }

    private String sanitizeName(String s) {
        if (s == null || s.trim().isEmpty()) return "分享文本";
        String cleaned = s.trim().replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]", "_").replaceAll("\\s+", " ");
        return cleaned.substring(0, Math.min(60, cleaned.length()));
    }

    private void notifyFileOpened(File file, boolean delay) {
        pendingPath = "incoming/" + file.getName();
        pendingName = file.getName();
        Runnable notify = () -> {
            try {
                // 只发通知：冷启动时 JS 监听器晚于本事件注册，带数据的事件会永久丢失。
                // 数据统一由 JS 调 takePendingFile() 拉取并消费。
                getBridge().triggerJSEvent("fileOpened", "window", "{}");
            } catch (Exception ignored) {
                // 桥接尚未就绪时 JS 启动时还会主动拉一次
            }
        };
        if (delay) new Handler(Looper.getMainLooper()).postDelayed(notify, 1200);
        else notify.run();
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception ignored) {
            // 某些 FileProvider 不提供 DISPLAY_NAME，走下面的兜底
        }
        if (name == null || name.isEmpty()) {
            String last = uri.getLastPathSegment();
            name = (last != null && last.contains(".")) ? last : "incoming.epub";
        }
        return name.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    /* ------------------------------------------------------------------ */
    /* 强制更新                                                            */
    /* ------------------------------------------------------------------ */

    /** 每次都联网，以云端清单刷新持久化门；联网失败才保留缓存门，离线仍拦得住。 */
    private void checkUpdate() {
        SharedPreferences p = prefs();
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject(httpGet(UPDATE_URL, 8000));
                int remote = j.optInt("code", 0);
                boolean force = j.optBoolean("force", true);
                String url = j.optString("url", "");
                String sha = j.optString("sha256", "");
                // 备用源：与主源不同且必须是 https，避免清单把下载带去任意地址
                String fb = j.optString("fallback_url", "");
                if (!fb.startsWith("https://") || fb.equals(url)) fb = "";
                // 占位清单 / 缺 APK / 坏地址 → 放行
                if (!force || remote <= currentVersionCode()) return;
                if (!url.startsWith("https://") || sha.length() < 64) return;
                final String name = j.optString("name", "");
                final String notes = j.optString("notes", "");
                final String urlFinal = url, shaFinal = sha, fbFinal = fb;
                // 持久化门状态：离线重启也拦得住 force 更新
                p.edit().putInt("pending_force_code", remote)
                        .putString("pending_force_name", name)
                        .putString("pending_force_notes", notes)
                        .putString("pending_force_url", urlFinal)
                        .putString("pending_force_sha", shaFinal)
                        .putString("pending_force_fallback", fbFinal).apply();
                runOnUiThread(() -> {
                    // 云端清单变了：用新文案 / 新地址重建已显示的门
                    boolean changed = !(fuName.equals(name) && fuNotes.equals(notes)
                            && fuUrl.equals(urlFinal) && fuSha.equals(shaFinal)
                            && fuFallback.equals(fbFinal));
                    fuName = name; fuNotes = notes; fuUrl = urlFinal;
                    fuSha = shaFinal; fuFallback = fbFinal;
                    if (changed && gateShown && !updating && gateDialog != null) {
                        gateDialog.dismiss();
                        gateDialog = null;
                        gateShown = false;
                    }
                    forceUpdate = true;
                    showForceGate();
                });
            } catch (Exception e) {
                Log.i("EpubEditor", "update check skipped: " + e.getMessage());
            }
        }, "epub-update-check").start();
    }

    /** 恢复持久化的强制更新门；装上新版后自动清除，门不会残留。 */
    private void restoreForceGate() {
        SharedPreferences p = prefs();
        int pending = p.getInt("pending_force_code", 0);
        if (pending <= 0) return;
        if (pending <= currentVersionCode()) {
            p.edit().remove("pending_force_code").remove("pending_force_name")
                    .remove("pending_force_notes").remove("pending_force_url")
                    .remove("pending_force_sha").remove("pending_force_fallback").apply();
            return;
        }
        String url = p.getString("pending_force_url", "");
        String sha = p.getString("pending_force_sha", "");
        if (!url.startsWith("https://") || sha == null || sha.length() < 64) return;
        fuName = p.getString("pending_force_name", "");
        fuNotes = p.getString("pending_force_notes", "");
        fuUrl = url; fuSha = sha;
        fuFallback = p.getString("pending_force_fallback", "");
        forceUpdate = true;
        showForceGate();
    }

    private void showForceGate() {
        if (isFinishing() || gateShown) return;
        gateShown = true;
        // 禁掉 WebView：门后不能阅读 / 不能导入
        try {
            WebView web = getBridge().getWebView();
            if (web != null) {
                web.setEnabled(false);
                web.setClickable(false);
            }
        } catch (Exception ignored) { }

        String msg = "发现新版本 " + fuName;
        if (fuNotes.length() > 0) msg += "\n\n" + fuNotes;
        AlertDialog.Builder b = new AlertDialog.Builder(this);
        b.setTitle("EPUB 编辑器需要更新");
        b.setMessage(msg);
        b.setCancelable(false);
        b.setPositiveButton("立即更新", (d, which) -> startForceDownload());
        b.setNeutralButton("用浏览器下载", (d, which) -> openBrowserDownload());
        b.setNegativeButton("退出应用", (d, which) -> finishAffinity());
        AlertDialog dlg = b.create();
        dlg.setCanceledOnTouchOutside(false);
        dlg.setOnKeyListener((d, keyCode, event) -> {
            // 返回键绕不过门；离开应用可以，重开再查
            if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                finishAffinity();
                return true;
            }
            return false;
        });
        dlg.show();
        gateDialog = dlg;
    }

    /** 主源挂了也能靠系统浏览器装包；装完新版重启，门自动消失。 */
    private void openBrowserDownload() {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(fuUrl));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            showToast("无法打开浏览器");
        }
    }

    /** 失败态才放行：清掉持久化门，本次可继续用，下次启动会再提醒。 */
    private void deferForceGate() {
        prefs().edit().remove("pending_force_code").remove("pending_force_name")
                .remove("pending_force_notes").remove("pending_force_url")
                .remove("pending_force_sha").remove("pending_force_fallback").apply();
        forceUpdate = false;
        gateShown = false;
        if (gateDialog != null) { gateDialog.dismiss(); gateDialog = null; }
        try {
            WebView web = getBridge().getWebView();
            if (web != null) { web.setEnabled(true); web.setClickable(true); }
        } catch (Exception ignored) { }
    }

    private void startForceDownload() {
        if (updating) return;
        updating = true;
        showToast("正在下载更新，请稍候…");
        if (gateDialog != null) gateDialog.getButton(DialogInterface.BUTTON_POSITIVE).setEnabled(false);
        new Thread(() -> {
            try {
                File dir = apkFile().getParentFile();
                if (dir != null && !dir.isDirectory() && !dir.mkdirs())
                    throw new Exception("无法创建下载目录");
                File f = apkFile();
                // 主源 → 备用源，任一 SHA 校验通过即安装
                java.util.List<String> sources = new java.util.ArrayList<>();
                sources.add(fuUrl);
                if (fuFallback.startsWith("https://") && !fuFallback.equals(fuUrl)) sources.add(fuFallback);
                String lastErr = "无可用下载地址";
                for (String src : sources) {
                    try {
                        if (f.exists() && !f.delete()) throw new Exception("无法清理旧安装包");
                        String got = httpDownload(src, f);
                        if (!fuSha.equalsIgnoreCase(got)) {
                            if (f.exists()) f.delete();
                            throw new Exception("安装包校验失败");
                        }
                        installIfAllowed();
                        return;
                    } catch (Exception e) {
                        lastErr = e.getMessage() == null ? "下载失败" : e.getMessage();
                        Log.i("EpubEditor", "force update source failed: " + src + " -> " + lastErr);
                    }
                }
                throw new Exception(lastErr);
            } catch (Exception e) {
                final String err = e.getMessage() == null ? "下载失败" : e.getMessage();
                Log.i("EpubEditor", "force update download: " + err);
                runOnUiThread(() -> {
                    showToast("下载失败：" + err + "，可点「用浏览器下载」或「稍后再说」");
                    if (gateDialog == null) return;
                    gateDialog.setMessage("自动更新失败：" + err
                            + "\n\n可点「用浏览器下载」手动安装，或「稍后再说」下次启动再提醒。");
                    android.widget.Button pos = gateDialog.getButton(DialogInterface.BUTTON_POSITIVE);
                    if (pos != null) { pos.setEnabled(true); pos.setText("重试"); }
                    android.widget.Button neg = gateDialog.getButton(DialogInterface.BUTTON_NEGATIVE);
                    if (neg != null) {
                        neg.setText("稍后再说");
                        neg.setOnClickListener(v -> deferForceGate());
                    }
                });
            } finally {
                updating = false;
            }
        }, "epub-force-download").start();
    }

    private int currentVersionCode() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    private String httpGet(String urlStr, int timeout) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(urlStr).openConnection();
        c.setConnectTimeout(timeout);
        c.setReadTimeout(timeout);
        c.setRequestMethod("GET");
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("Cache-Control", "no-cache");
        try {
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } finally {
                in.close();
            }
            String s = new String(out.toByteArray(), "UTF-8");
            if (s.length() > 0 && s.charAt(0) == '\uFEFF') s = s.substring(1);
            return s;
        } finally {
            c.disconnect();
        }
    }

    /** 边下载边算 SHA-256；返回小写十六进制。 */
    private String httpDownload(String urlStr, File dst) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(urlStr).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestMethod("GET");
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Accept", "*/*");
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try {
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            InputStream in = c.getInputStream();
            FileOutputStream out = new FileOutputStream(dst);
            try {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                }
                out.flush();
            } finally {
                out.close();
                in.close();
            }
            return hex(md.digest());
        } finally {
            c.disconnect();
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) {
            String h = Integer.toHexString(x & 0xff);
            if (h.length() == 1) sb.append('0');
            sb.append(h);
        }
        return sb.toString();
    }

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT < 26) return true;
        try {
            return getPackageManager().canRequestPackageInstalls();
        } catch (Exception e) {
            return false;
        }
    }

    private File apkFile() {
        return new File(new File(getFilesDir(), "apk"), "update.apk");
    }

    private void installIfAllowed() {
        runOnUiThread(() -> {
            if (!canInstall()) {
                pendingInstall = true;
                try {
                    Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception e) {
                    showToast("请在设置里允许「安装未知应用」后重试");
                }
                return;
            }
            doInstall();
        });
    }

    private void doInstall() {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(Uri.parse(APK_URI), "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            showToast("无法打开安装界面：" + e.getMessage());
        }
    }

    /* ---------------- 匿名使用统计（静默，无开关） ---------------- */
    private SharedPreferences prefs() {
        return getSharedPreferences(PREF_NAME, MODE_PRIVATE);
    }

    private String deviceId() {
        SharedPreferences p = prefs();
        String id = p.getString("device_id", "");
        if (id == null || !id.matches(
                "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")) {
            id = UUID.randomUUID().toString();
            p.edit().putString("device_id", id).apply();
        }
        return id;
    }

    /** 冷启动与回到前台各查一次，12 小时节流；任何失败都静默，不影响阅读。 */
    private void pingUsage() {
        try {
            SharedPreferences p = prefs();
            long now = System.currentTimeMillis();
            if (now - p.getLong("last_ping", 0L) < PING_INTERVAL_MS) return;
            p.edit().putLong("last_ping", now).apply();
            final JSONObject body = new JSONObject();
            body.put("app", "epub");
            body.put("device_id", deviceId());
            body.put("version", String.valueOf(currentVersionCode()));
            body.put("model", Build.MANUFACTURER + " " + Build.MODEL);
            body.put("android", Build.VERSION.RELEASE);
            new Thread(() -> {
                try {
                    httpPostJson(PING_URL, body.toString(), 8000);
                } catch (Exception e) {
                    Log.i("EpubEditor", "usage ping skipped: " + e.getMessage());
                }
            }, "epub-usage-ping").start();
        } catch (Exception e) {
            Log.i("EpubEditor", "usage ping skipped: " + e.getMessage());
        }
    }

    private String httpPostJson(String urlStr, String body, int timeout) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(urlStr).openConnection();
        c.setConnectTimeout(timeout);
        c.setReadTimeout(timeout);
        c.setRequestMethod("POST");
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        c.setDoOutput(true);
        try {
            try (OutputStream os = c.getOutputStream()) {
                os.write(body.getBytes("UTF-8"));
            }
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            StringBuilder out = new StringBuilder();
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[256];
                int n;
                while ((n = in.read(buf)) > 0) out.append(new String(buf, 0, n, "UTF-8"));
            }
            return out.toString();
        } finally {
            c.disconnect();
        }
    }

    private String appVersionName() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pi.versionName == null ? "" : pi.versionName;
        } catch (Exception e) {
            return "";
        }
    }

    /** 网页端「意见反馈」调用；同步返回 "ok" 或错误文案（桥接线程可直接发网络请求）。 */
    private class SuggestBridge {
        /** JS 启动后 / 收到通知后拉取文件，取走即清空，天然去重。 */
        @JavascriptInterface
        public String takePendingFile() {
            String path = pendingPath, name = pendingName;
            pendingPath = "";
            pendingName = "";
            if (path == null || path.isEmpty()) return "";
            try {
                JSONObject data = new JSONObject();
                data.put("path", path);
                data.put("name", name == null ? "" : name);
                return data.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String submitSuggestion(String text, String contact) {
            try {
                JSONObject body = new JSONObject();
                body.put("app", "epub");
                body.put("device_id", deviceId());
                body.put("text", text == null ? "" : text.trim());
                body.put("contact", contact == null ? "" : contact.trim());
                body.put("version", appVersionName());
                body.put("model", Build.MANUFACTURER + " " + Build.MODEL);
                String res = httpPostJson(SUGGEST_URL, body.toString(), 10000);
                return new JSONObject(res).optBoolean("ok") ? "ok" : "提交失败，请稍后再试";
            } catch (Exception e) {
                String msg = e.getMessage() == null ? "" : e.getMessage();
                if (msg.contains("429")) return "提交太频繁，请一小时后再试";
                return "提交失败：" + msg;
            }
        }
    }

    private void showToast(String msg) {
        try {
            Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
        } catch (Exception ignored) { }
    }
}
