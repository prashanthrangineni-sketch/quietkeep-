package com.pranix.quietkeep.services;

import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.app.Notification;

import org.json.JSONObject;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * PaymentNotificationListener — Track A5 Payment / Banking Notification Auto-Capture
 *
 * Strictly listens for incoming bank & UPI notifications from verified financial apps
 * and keeps them on the phone for the app to read (D10-B). Nothing is sent.
 *
 * Whitelist covers top Indian UPI apps and scheduled commercial banks.
 */
public class PaymentNotificationListener extends NotificationListenerService {
    private static final String TAG = "QK_PAYMENT_NOTIF";

    public static final Set<String> ALLOWED_BANK_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        // UPI & Wallet Apps
        "com.phonepe.app",                    // PhonePe
        "net.one97.paytm",                    // Paytm
        "com.google.android.apps.nfc.phone",   // Google Pay (GPay)
        "com.google.android.apps.nbu.paisa.user", // Google Pay India (the app most shops use; missing until D10-B)
        "in.org.npci.upiapp",                 // BHIM NPCI
        "com.dreamplug.androidapp",           // CRED
        "in.amazon.mShop.android.shopping",   // Amazon Pay
        "com.mobikwik_new",                   // MobiKwik
        "com.freecharge.android",             // Freecharge
        "com.tatadigital.tcp",                // Tata Neu / Tata Pay
        "com.naviapp",                        // Navi UPI
        "money.jupiter",                      // Jupiter Money
        "money.fi",                           // Fi Money

        // Major Public & Private Sector Indian Banks
        "com.sbi.SBIFreedomPlus",             // SBI Yono Lite
        "com.sbi.lotusintouch",               // SBI Yono
        "com.snapwork.hdfc",                  // HDFC MobileBanking
        "com.enstage.wibmo.hdfc",             // HDFC PayZapp
        "com.csam.icici.bank.imobile",        // ICICI iMobile Pay
        "com.icicibank.pockets",              // ICICI Pockets
        "com.axis.mobile",                    // Axis Mobile
        "com.msf.kbank.mobile",               // Kotak 811
        "com.bankofbaroda.mconnect",          // bob World (Bank of Baroda)
        "com.pnb.one",                        // PNB ONE (Punjab National Bank)
        "com.canarabank.mobility",            // Canara ai1
        "com.infrasofttech.uboi",             // Union Bank Vyom
        "com.idfcfirstbank.optimus",          // IDFC FIRST Bank
        "com.rblbank.mobank",                 // RBL MoBank
        "com.fss.indus",                      // IndusInd Bank INDIE
        "com.sc.mobile.in",                   // Standard Chartered India
        "com.citibank.mobile.in"              // Citi Mobile India
    )));

    private String lastTextHash = "";
    private long lastTextTime = 0;

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();

        // STRICT PACKAGE FILTER: Must match approved banking/UPI whitelist only.
        // No broad substring matching.
        if (pkg != null && ALLOWED_BANK_PACKAGES.contains(pkg)) {
            Notification notification = sbn.getNotification();
            if (notification == null || notification.extras == null) return;

            CharSequence titleChar = notification.extras.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence textChar = notification.extras.getCharSequence(Notification.EXTRA_TEXT);

            String title = titleChar != null ? titleChar.toString() : "";
            String text = textChar != null ? textChar.toString() : "";
            String combined = (title + " " + text).trim();

            if (combined.isEmpty()) return;

            Log.d(TAG, "Bank/UPI notification kept from " + pkg); // never the text: it holds names and amounts

            // Deduplicate within 1 minute window
            String currentHash = combined.hashCode() + "";
            long now = System.currentTimeMillis();
            if (currentHash.equals(lastTextHash) && (now - lastTextTime < 60000)) {
                Log.d(TAG, "Duplicate notification skipped");
                return;
            }

            lastTextHash = currentHash;
            lastTextTime = now;

            keepAlert(pkg, combined);
        }
    }

    // ── D10-B (10 Dec 2026): the alert stays on this phone ──────────────────
    // This used to POST the text to /api/finance/sms-expense with no sign-in,
    // so the server refused every one (401) and nothing was ever captured.
    // Now the alert is kept here, in a short local list, and the app reads it
    // while it is open (PerceptionPlugin.takePaymentAlerts) to put a "seen in
    // PhonePe" line next to a waiting UPI order. Nothing leaves the phone.
    public static final String ALERT_PREFS = "qk_payment_alerts";
    public static final String ALERT_KEY = "alerts";
    static final int MAX_ALERTS = 30;
    static final long MAX_AGE_MS = 48L * 3600 * 1000;

    private void keepAlert(String pkg, String text) {
        keepAlert(getApplicationContext(), pkg, text, System.currentTimeMillis());
    }

    static synchronized void keepAlert(android.content.Context ctx, String pkg, String text, long at) {
        try {
            android.content.SharedPreferences prefs = ctx.getSharedPreferences(ALERT_PREFS, android.content.Context.MODE_PRIVATE);
            org.json.JSONArray old = new org.json.JSONArray(prefs.getString(ALERT_KEY, "[]"));
            org.json.JSONArray kept = new org.json.JSONArray();
            for (int i = 0; i < old.length(); i++) {
                JSONObject o = old.optJSONObject(i);
                if (o != null && at - o.optLong("at", 0) < MAX_AGE_MS) kept.put(o);
            }
            JSONObject alert = new JSONObject();
            alert.put("app", pkg);
            alert.put("text", text.length() > 300 ? text.substring(0, 300) : text);
            alert.put("at", at);
            kept.put(alert);
            org.json.JSONArray out = new org.json.JSONArray();
            for (int i = Math.max(0, kept.length() - MAX_ALERTS); i < kept.length(); i++) out.put(kept.get(i));
            prefs.edit().putString(ALERT_KEY, out.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Could not keep payment alert: " + e.getMessage());
        }
    }

    /** Returns every kept alert and empties the list. */
    public static synchronized org.json.JSONArray takeAlerts(android.content.Context ctx) {
        android.content.SharedPreferences prefs = ctx.getSharedPreferences(ALERT_PREFS, android.content.Context.MODE_PRIVATE);
        org.json.JSONArray out;
        try { out = new org.json.JSONArray(prefs.getString(ALERT_KEY, "[]")); }
        catch (Exception e) { out = new org.json.JSONArray(); }
        prefs.edit().remove(ALERT_KEY).apply();
        return out;
    }
}