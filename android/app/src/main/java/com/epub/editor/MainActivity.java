package com.epub.editor;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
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

public class MainActivity extends BridgeActivity {
    /* ================= 用其他应用打开（.epub/.txt/.md） ================= */
    private String pendingPath;
    private String pendingName;

    /* ================= 应用内强制更新（照搬开放书库，托管在 PythonAnywhere） =================
       冷启动 GET /epub/update.json；远程 code > 本机且 force=true 时弹不可取消的门，
       只有「立即更新 / 退出应用」，返回键绕不过；下载 APK → 校验 SHA-256 → 系统安装器。
       断网 / 站点休眠 / 清单损坏 / 占位文件一律放行，绝不把离线用户锁死。 */
    private static final String UPDATE_URL = "https://soshu.pythonanywhere.com/epub/update.json";
    // 复用 Capacitor 自带 androidx FileProvider；apk_update → files/apk/（见 file_paths.xml）
    private static final String APK_URI = "content://com.epub.editor.fileprovider/apk_update/update.apk";

    private volatile boolean updating = false;
    private boolean pendingInstall = false;
    private volatile boolean forceUpdate = false;
    private boolean gateShown = false;
    private AlertDialog gateDialog = null;
    private String fuName = "", fuNotes = "", fuUrl = "", fuSha = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleIncoming(getIntent(), true);
        startupUpdateCheck(); // 冷启动强制更新门：联网失败不阻塞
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
        // 从「安装未知应用」设置页返回后，已授权就自动续装
        if (pendingInstall) {
            pendingInstall = false;
            if (apkFile().isFile() && canInstall()) doInstall();
        }
        // 取消系统安装器 / 权限页不能绕过更新门
        if (forceUpdate && !gateShown) showForceGate();
    }

    /* ------------------------------------------------------------------ */
    /* 文件关联打开                                                        */
    /* ------------------------------------------------------------------ */

    // 从「用其他应用打开」接收文件：复制到缓存，再通知前端按普通导入流程处理
    private void handleIncoming(Intent intent, boolean delay) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null) return;
        String name = displayName(uri);
        File dir = new File(getCacheDir(), "incoming");
        if (!dir.exists() && !dir.mkdirs()) return;
        File out = new File(dir, name);
        try (InputStream in = getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) return;
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        } catch (Exception e) {
            return;
        }
        pendingPath = "incoming/" + out.getName();
        pendingName = name;
        Runnable notify = () -> {
            try {
                JSONObject data = new JSONObject();
                data.put("path", pendingPath);
                data.put("name", pendingName);
                getBridge().triggerJSEvent("fileOpened", "window", data.toString());
            } catch (Exception ignored) {
                // WebView 尚未就绪时忽略，冷启动场景下上面已做延时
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

    private void startupUpdateCheck() {
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject(httpGet(UPDATE_URL, 8000));
                int remote = j.optInt("code", 0);
                boolean force = j.optBoolean("force", true);
                String url = j.optString("url", "");
                String sha = j.optString("sha256", "");
                // 占位清单 / 缺 APK / 坏地址 → 放行
                if (!force || remote <= currentVersionCode()) return;
                if (!url.startsWith("https://") || sha.length() < 64) return;
                final String name = j.optString("name", "");
                final String notes = j.optString("notes", "");
                final String fuUrlFinal = url, fuShaFinal = sha;
                runOnUiThread(() -> {
                    fuName = name; fuNotes = notes; fuUrl = fuUrlFinal; fuSha = fuShaFinal;
                    forceUpdate = true;
                    showForceGate();
                });
            } catch (Exception e) {
                Log.i("EpubEditor", "startup update check skipped: " + e.getMessage());
            }
        }, "epub-startup-update").start();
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
        msg += "\n\n覆盖安装不会清空本地书库。";
        AlertDialog.Builder b = new AlertDialog.Builder(this);
        b.setTitle("EPUB 编辑器需要更新");
        b.setMessage(msg);
        b.setCancelable(false);
        b.setPositiveButton("立即更新", (d, which) -> startForceDownload());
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
                if (f.exists() && !f.delete()) throw new Exception("无法清理旧安装包");
                String got = httpDownload(fuUrl, f);
                if (!fuSha.equalsIgnoreCase(got)) {
                    if (f.exists()) f.delete();
                    throw new Exception("安装包校验失败");
                }
                installIfAllowed();
            } catch (Exception e) {
                Log.i("EpubEditor", "force update download: " + e.getMessage());
                showToast("下载失败：" + e.getMessage() + "，请点「立即更新」重试");
                runOnUiThread(() -> {
                    if (gateDialog != null)
                        gateDialog.getButton(DialogInterface.BUTTON_POSITIVE).setEnabled(true);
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
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try {
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            InputStream in = c.getInputStream();
            FileOutputStream out = new FileOutputStream(dst);
            try {
                byte[] buf = new byte[8192];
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

    private void showToast(String msg) {
        try {
            Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
        } catch (Exception ignored) { }
    }
}
