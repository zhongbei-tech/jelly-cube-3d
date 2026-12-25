package com.northend.privacy;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import com.cocos.lib.GlobalObject;
import com.google.firebase.FirebaseApp;
import com.google.firebase.analytics.FirebaseAnalytics;
import com.google.firebase.crashlytics.FirebaseCrashlytics;
import java.util.Locale;
import org.json.JSONObject;

// Ad consent is unrelated to these two choices. No identifier or free-form text is logged.
public final class GameData {
    private static final boolean LEGACY_ANALYTICS = false;
    private static final String KEY = "northend.privacy.v1";
    private static volatile boolean analytics;
    private static SharedPreferences prefs(Activity a) { return a.getSharedPreferences(KEY, 0); }

    private static void apply(Activity a) {
        boolean usage = prefs(a).getBoolean("usage", false);
        boolean crashes = prefs(a).getBoolean("crashes", false);
        analytics = usage && !LEGACY_ANALYTICS;
        if (FirebaseApp.getApps(a).isEmpty()) {
            if (!usage && !crashes && !LEGACY_ANALYTICS) return;
            if (FirebaseApp.initializeApp(a) == null) return;
        }
        if (!LEGACY_ANALYTICS) FirebaseAnalytics.getInstance(a).setAnalyticsCollectionEnabled(usage);
        FirebaseCrashlytics sdk = FirebaseCrashlytics.getInstance();
        if (!crashes) sdk.deleteUnsentReports();
        sdk.setCrashlyticsCollectionEnabled(crashes);
    }

    public static boolean start() {
        Activity a = GlobalObject.getActivity();
        if (a != null) a.runOnUiThread(() -> apply(a));
        return a != null;
    }

    public static void event(String name, String json) {
        if (!analytics || !name.matches("[a-z][a-z_0-9]{0,39}")) return;
        Activity a = GlobalObject.getActivity();
        if (a == null) return;
        try {
            JSONObject data = new JSONObject(json);
            Bundle params = new Bundle();
            for (String k : new String[]{"level","level_id","stage","success","score","moves","duration","stars","attempt"}) {
                Object value = data.opt(k);
                if (value instanceof Number) params.putLong(k, ((Number)value).longValue());
                if (value instanceof Boolean) params.putLong(k, (Boolean)value ? 1 : 0);
            }
            if (analytics) FirebaseAnalytics.getInstance(a).logEvent(name, params);
        } catch (Exception ignored) { /* Telemetry must not block play. */ }
    }

    public static boolean manage(String policy) {
        Activity a = GlobalObject.getActivity();
        if (a == null || a.isFinishing() || a.isDestroyed()) return false;
        a.runOnUiThread(() -> {
            if (a.isFinishing() || a.isDestroyed()) return;
            boolean zh = Locale.getDefault().getLanguage().equals("zh");
            String usage = zh ? "使用统计" : "Usage analytics";
            String crashes = zh ? "崩溃报告" : "Crash reports";
            String details = zh ? "允许 Google Firebase 收集使用事件和设备信息以改进游戏，或收集崩溃堆栈和设备信息以修复故障。可随时在此关闭。未成年人请由监护人选择。" :
                "Firebase can collect usage events and device data to improve play, or crash logs and device data to fix errors. Optional. Change here anytime. Parents should choose for minors.";
            if (LEGACY_ANALYTICS) details = zh ? "允许 Firebase 收集崩溃堆栈和设备信息以修复故障。可随时关闭。" :
                "Allow Firebase to collect crash logs and device data to fix errors. Optional. Change here anytime.";
            SharedPreferences p = prefs(a);
            boolean[] selected = LEGACY_ANALYTICS ? new boolean[]{p.getBoolean("crashes", false)}
                : new boolean[]{p.getBoolean("usage", false),p.getBoolean("crashes", false)};
            android.widget.TextView note = new android.widget.TextView(a);
            int inset = (int)(22 * a.getResources().getDisplayMetrics().density);
            note.setPadding(inset,inset,inset,inset/2);
            note.setText(details);
            note.setTextSize(15);
            AlertDialog.Builder dialog = new AlertDialog.Builder(a)
                .setCustomTitle(note)
                .setMultiChoiceItems(LEGACY_ANALYTICS ? new String[]{crashes} : new String[]{usage, crashes},
                    selected, (d,i,on) -> selected[i]=on)
                .setNegativeButton(android.R.string.cancel,null)
                .setPositiveButton(zh ? "保存" : "Save", (d,i) -> {
                    p.edit().putBoolean("usage", !LEGACY_ANALYTICS && selected[0])
                        .putBoolean("crashes", selected[selected.length-1]).apply();
                    apply(a);
                });
            if (policy.startsWith("https://")) dialog.setNeutralButton(zh ? "隐私政策" : "Privacy policy", (d,i) -> {
                try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(policy))); }
                catch (android.content.ActivityNotFoundException ignored) {}
            });
            dialog.show();
        });
        return true;
    }
}
