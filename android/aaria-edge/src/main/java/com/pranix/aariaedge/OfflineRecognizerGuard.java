package com.pranix.aariaedge;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.MessageDigest;

/**
 * The offline Telugu recogniser (setting "offlineRecognizer", OFF by default): decides, for one piece of speech,
 * whether the phone may write it down itself with Koyal te-120M, or whether it must go to the cloud as before.
 *
 * Plain Java with no Android calls, so every rule is tested on a desk. The plugin reads the phone (memory, heat,
 * battery) into a {@link Device} and asks {@link #skipReason}. A null answer means "decode on the phone"; any other
 * answer is the reason it goes to the cloud instead, and the app is told that reason.
 *
 * Only the BASE Koyal te-120M model is used: the model file's SHA-256 must equal the one in the signed model list
 * (release models-2026-10). Any other file in the Telugu folder (the IndicConformer switch-back model, or a
 * fine-tuned test copy such as the one rejected in pranix-aaria PR #243) is refused with "not_koyal_base".
 *
 * The limits below are CHOSEN, not measured on a phone. The phone test (Samsung A50s class) decides whether they
 * stay. They are deliberately cautious: when in doubt, the cloud path is used, which is what happens today.
 */
public final class OfflineRecognizerGuard {

    public static final String ENGINE = "koyal-te-120m";
    public static final String LANG = "te";

    /** Base Koyal te-120M, int8, as in the signed model list (models-2026-10/manifest.json, file te-koyal__model.int8.onnx). */
    public static final String KOYAL_BASE_SHA256 = "8bbb11bd7cfe543148c49d24dba845395a8a683f82a63841ad6b90589e562781";
    public static final long KOYAL_BASE_BYTES = 138_417_172L;
    public static final String MODEL_FILE = "model.int8.onnx";

    /** Licence notice. CC-BY-4.0 asks for this attribution wherever the model is used. */
    public static final String LICENCE = "CC-BY-4.0";
    public static final String LICENCE_URL = "https://creativecommons.org/licenses/by/4.0/legalcode";
    public static final String ATTRIBUTION = "Koyal te-120M by Adalat AI (https://huggingface.co/adalat-ai/koyal-te-120m-1.0), "
            + "licensed under CC-BY-4.0. Converted by Pranix to ONNX and quantised to int8. "
            + "Encoder from AI4Bharat MahaDhwani, MIT.";

    // ---- Limits (chosen, not measured) ----
    /** Phones with less memory than this never decode on the phone. A 4 GB phone (Samsung A50s) reports about 3.6 GB. */
    public static final long MIN_TOTAL_RAM_MB = 3000;
    /** Free memory needed at the moment of decoding: the model is already loaded for the wake check, this covers the decode itself. */
    public static final long MIN_FREE_RAM_MB = 350;
    /** Longest speech decoded on the phone. Longer speech goes to the cloud. */
    public static final long MAX_SPEECH_MS = 12_000;
    /** Longest the person should wait for the phone's own answer. */
    public static final long DECODE_BUDGET_MS = 4_000;
    /** Until the phone has been timed, decoding is assumed to take this long per second of speech. */
    public static final double PRIOR_RTF = 0.35;
    /** A decode slower than real time, or over the budget, counts as slow. This many slow decodes in a row pause the feature. */
    public static final int SLOW_STREAK_LIMIT = 3;
    /** How long the feature rests after the slow streak. Speech goes to the cloud meanwhile. */
    public static final long SLOW_PAUSE_MS = 24L * 60 * 60 * 1000;
    /** Heat at or above this Android thermal status (SEVERE) stops phone decoding. */
    public static final int THERMAL_SEVERE = 3;
    /** On battery below this, phone decoding stops (charging is always fine). */
    public static final int MIN_BATTERY_PCT = 15;
    private static final double EMA_WEIGHT = 0.3;

    /** What the phone looks like right now. */
    public static final class Device {
        public final long totalRamMb;
        public final long freeRamMb;
        public final boolean lowMemory;
        public final boolean lowRamDevice;
        public final int thermalStatus;
        public final int batteryPct;
        public final boolean charging;

        public Device(long totalRamMb, long freeRamMb, boolean lowMemory, boolean lowRamDevice,
                      int thermalStatus, int batteryPct, boolean charging) {
            this.totalRamMb = totalRamMb;
            this.freeRamMb = freeRamMb;
            this.lowMemory = lowMemory;
            this.lowRamDevice = lowRamDevice;
            this.thermalStatus = thermalStatus;
            this.batteryPct = batteryPct;
            this.charging = charging;
        }
    }

    public enum ModelState { READY, MISSING, NOT_KOYAL_BASE }

    // ---- Timing memory (kept on the phone by the plugin) ----
    private double rtf;          // seconds of decoding per second of speech; 0 = not timed yet
    private int slowStreak;
    private long pausedUntil;    // wall clock, ms; 0 = not paused
    private long lastDecodeMs;

    public OfflineRecognizerGuard() {
        this(0, 0, 0, 0);
    }

    public OfflineRecognizerGuard(double rtf, int slowStreak, long pausedUntil, long lastDecodeMs) {
        this.rtf = rtf;
        this.slowStreak = slowStreak;
        this.pausedUntil = pausedUntil;
        this.lastDecodeMs = lastDecodeMs;
    }

    public synchronized double rtf() { return rtf; }
    public synchronized int slowStreak() { return slowStreak; }
    public synchronized long pausedUntil() { return pausedUntil; }
    public synchronized long lastDecodeMs() { return lastDecodeMs; }

    /**
     * Null when this speech may be decoded on the phone. Otherwise why not:
     * off, not_telugu, model_missing, not_koyal_base, device_unknown, low_ram_phone, low_memory_now, too_hot,
     * low_battery, too_long, too_slow (resting after slow decodes), would_be_slow.
     */
    public synchronized String skipReason(boolean on, String lang, ModelState model, Device device, long speechMs, long now) {
        if (!on) return "off";
        if (!LANG.equals(lang)) return "not_telugu";
        if (model == null || model == ModelState.MISSING) return "model_missing";
        if (model == ModelState.NOT_KOYAL_BASE) return "not_koyal_base";
        if (device == null) return "device_unknown";
        if (device.lowRamDevice || device.totalRamMb < MIN_TOTAL_RAM_MB) return "low_ram_phone";
        if (device.lowMemory || device.freeRamMb < MIN_FREE_RAM_MB) return "low_memory_now";
        if (device.thermalStatus >= THERMAL_SEVERE) return "too_hot";
        if (!device.charging && device.batteryPct >= 0 && device.batteryPct < MIN_BATTERY_PCT) return "low_battery";
        if (speechMs > MAX_SPEECH_MS) return "too_long";
        if (pausedUntil > now) return "too_slow";
        double useRtf = rtf > 0 ? rtf : PRIOR_RTF;
        if (speechMs * useRtf > DECODE_BUDGET_MS) return "would_be_slow";
        return null;
    }

    /** After a phone decode: learns how fast this phone is, and rests the feature after repeated slow decodes. */
    public synchronized void recordDecode(long speechMs, long decodeMs, long now) {
        lastDecodeMs = decodeMs;
        if (speechMs <= 0) return;
        double thisRtf = (double) decodeMs / (double) speechMs;
        rtf = rtf > 0 ? (EMA_WEIGHT * thisRtf + (1 - EMA_WEIGHT) * rtf) : thisRtf;
        boolean slow = decodeMs > DECODE_BUDGET_MS || thisRtf > 1.0;
        if (slow) {
            slowStreak++;
            if (slowStreak >= SLOW_STREAK_LIMIT) {
                pausedUntil = now + SLOW_PAUSE_MS;
                slowStreak = 0;
            }
        } else {
            slowStreak = 0;
        }
    }

    /** Saved form: "rtf,slowStreak,pausedUntil,lastDecodeMs". */
    public synchronized String save() {
        return rtf + "," + slowStreak + "," + pausedUntil + "," + lastDecodeMs;
    }

    /** Reads {@link #save()}; anything unreadable starts afresh. */
    public static OfflineRecognizerGuard load(String saved) {
        if (saved == null || saved.isEmpty()) return new OfflineRecognizerGuard();
        try {
            String[] p = saved.split(",");
            return new OfflineRecognizerGuard(Double.parseDouble(p[0]), Integer.parseInt(p[1]),
                    Long.parseLong(p[2]), Long.parseLong(p[3]));
        } catch (Exception e) {
            return new OfflineRecognizerGuard();
        }
    }

    // ---- Model check ----

    /** Remembers the last checked file (size, time changed, SHA-256) so the 138 MB file is hashed once, not on every use. */
    public interface ShaMemo {
        String get(String sizeAndTime);
        void put(String sizeAndTime, String sha256);
    }

    /** Is the Telugu model folder the base Koyal te-120M? Hashes the model file once per change. */
    public static ModelState checkModel(File teDir, ShaMemo memo) {
        File model = new File(teDir, MODEL_FILE);
        if (!model.isFile() || !new File(teDir, "tokens.txt").isFile()) return ModelState.MISSING;
        if (model.length() != KOYAL_BASE_BYTES) return ModelState.NOT_KOYAL_BASE;
        String key = model.length() + ":" + model.lastModified();
        String sha = memo != null ? memo.get(key) : null;
        if (sha == null) {
            try {
                sha = sha256(model);
            } catch (Exception e) {
                return ModelState.MISSING;
            }
            if (memo != null) memo.put(key, sha);
        }
        return KOYAL_BASE_SHA256.equalsIgnoreCase(sha) ? ModelState.READY : ModelState.NOT_KOYAL_BASE;
    }

    static String sha256(File f) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) digest.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : digest.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}
