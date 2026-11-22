package com.epub.editor;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {
    private String pendingPath;
    private String pendingName;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleIncoming(getIntent(), true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncoming(intent, false);
    }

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
}
