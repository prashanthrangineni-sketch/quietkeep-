package com.pranix.aariaedge;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.File;

/**
 * The phone side of the offline Telugu recogniser (see {@link OfflineRecognizerGuard} for the rules).
 * Keeps the on/off setting and the timing memory in the app's own settings, and reads the phone's memory,
 * heat and battery. Every reading that fails makes the speech go to the cloud, never crash.
 */
class OfflineRecognizer {

    static final String PREFS = "aaria_prefs";
    static final String PREF_ON = "aaria_offline_recognizer";
    static final String PREF_TIMING = "aaria_offline_timing";
    static final String PREF_SHA_KEY = "aaria_offline_sha_key";
    static final String PREF_SHA = "aaria_offline_sha";

    /** Reads the phone. Tests replace it. */
    interface DeviceReader {
        OfflineRecognizerGuard.Device read(Context context);
    }
    static DeviceReader deviceReader = OfflineRecognizer::readPhone;

    /** Checks the Telugu model folder. Tests replace it. */
    interface ModelChecker {
        OfflineRecognizerGuard.ModelState check(Context context, SharedPreferences prefs);
    }
    static ModelChecker modelChecker = OfflineRecognizer::checkModelOnPhone;

    /** Wall clock. Tests replace it. */
    interface Clock { long now(); }
    static Clock clock = System::currentTimeMillis;

    private final Context context;
    private OfflineRecognizerGuard guard;

    OfflineRecognizer(Context context) {
        this.context = context;
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    boolean isOn() {
        try {
            SharedPreferences p = prefs();
            return p != null && p.getBoolean(PREF_ON, false);
        } catch (Throwable t) {
            return false;
        }
    }

    void setOn(boolean on) {
        prefs().edit().putBoolean(PREF_ON, on).apply();
    }

    synchronized OfflineRecognizerGuard guard() {
        if (guard == null) {
            String saved = null;
            try {
                SharedPreferences p = prefs();
                if (p != null) saved = p.getString(PREF_TIMING, null);
            } catch (Throwable ignored) {}
            guard = OfflineRecognizerGuard.load(saved);
        }
        return guard;
    }

    OfflineRecognizerGuard.ModelState modelState() {
        try {
            return modelChecker.check(context, prefs());
        } catch (Throwable t) {
            return OfflineRecognizerGuard.ModelState.MISSING;
        }
    }

    /** Null: decode this speech on the phone. Otherwise the reason it goes to the cloud. */
    String skipReason(String lang, long speechMs) {
        if (!isOn()) return "off";
        if (!OfflineRecognizerGuard.LANG.equals(lang)) return "not_telugu";
        OfflineRecognizerGuard.Device device;
        try {
            device = deviceReader.read(context);
        } catch (Throwable t) {
            device = null;
        }
        return guard().skipReason(true, lang, modelState(), device, speechMs, clock.now());
    }

    void recordDecode(long speechMs, long decodeMs) {
        OfflineRecognizerGuard g = guard();
        g.recordDecode(speechMs, decodeMs, clock.now());
        try {
            prefs().edit().putString(PREF_TIMING, g.save()).apply();
        } catch (Throwable ignored) {}
    }

    // ---- Phone readings ----

    static OfflineRecognizerGuard.Device readPhone(Context context) {
        android.app.ActivityManager am = (android.app.ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return null;
        android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        if (mi.totalMem <= 0) return null;
        int thermal = 0;
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            android.os.PowerManager pm = (android.os.PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) thermal = pm.getCurrentThermalStatus();
        }
        int batteryPct = -1;
        boolean charging = false;
        android.content.Intent battery = context.registerReceiver(null,
                new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED));
        if (battery != null) {
            int level = battery.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1);
            int scale = battery.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, -1);
            if (level >= 0 && scale > 0) batteryPct = (int) (level * 100L / scale);
            int status = battery.getIntExtra(android.os.BatteryManager.EXTRA_STATUS, -1);
            charging = status == android.os.BatteryManager.BATTERY_STATUS_CHARGING
                    || status == android.os.BatteryManager.BATTERY_STATUS_FULL;
        }
        return new OfflineRecognizerGuard.Device(
                mi.totalMem / (1024 * 1024), mi.availMem / (1024 * 1024), mi.lowMemory, am.isLowRamDevice(),
                thermal, batteryPct, charging);
    }

    static OfflineRecognizerGuard.ModelState checkModelOnPhone(Context context, SharedPreferences prefs) {
        File teDir = new File(new File(context.getFilesDir(), "models"), OfflineRecognizerGuard.LANG);
        return OfflineRecognizerGuard.checkModel(teDir, new OfflineRecognizerGuard.ShaMemo() {
            @Override
            public String get(String sizeAndTime) {
                if (prefs == null) return null;
                return sizeAndTime.equals(prefs.getString(PREF_SHA_KEY, null)) ? prefs.getString(PREF_SHA, null) : null;
            }

            @Override
            public void put(String sizeAndTime, String sha256) {
                if (prefs == null) return;
                prefs.edit().putString(PREF_SHA_KEY, sizeAndTime).putString(PREF_SHA, sha256).apply();
            }
        });
    }
}
