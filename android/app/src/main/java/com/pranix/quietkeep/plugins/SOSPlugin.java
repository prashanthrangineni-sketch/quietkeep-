package com.pranix.quietkeep.plugins;

import android.Manifest;
import android.app.StatusBarManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.pranix.quietkeep.activities.SosCountdownActivity;
import com.pranix.quietkeep.R;
import com.pranix.quietkeep.services.SosLauncher;
import com.pranix.quietkeep.services.SosTileAdd;
import com.pranix.quietkeep.services.SosTileService;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * SOSPlugin - the phone side of SOS. (AARIA_ONE_PLAN item 3)
 *
 *   dispatch112()          open the dialler at 112 (the person presses call)
 *   syncContacts(contacts) keep the emergency contacts ON THE PHONE, so an SOS
 *                          works with no internet and no server
 *   trigger(source)        start the ten-second countdown screen; after it,
 *                          the phone itself sends the SMS (SosCountdownActivity)
 *   requestSmsPermission() ask for SEND_SMS; without it the countdown ends in
 *                          the SMS composer instead (the person presses Send)
 *   status()               permission state, contacts saved, whether an SOS
 *                          is running right now
 *   journal()              the on-phone record of every trigger/cancel/sent/
 *                          delivered, with timings - the item-3 evidence
 *   tileStatus()           is the SOS quick-settings tile in the panel, and
 *                          can this phone add it with one tap (Android 13+)
 *   addTile()              Android 13+: Android's own "Add SOS tile?" prompt.
 *                          Older phones: { supported: false } - the app shows
 *                          the steps to add it by hand.
 */
@CapacitorPlugin(
    name = "SOSPlugin",
    permissions = { @Permission(strings = { Manifest.permission.SEND_SMS }, alias = "sms") }
)
public class SOSPlugin extends Plugin {
    private static final String TAG = "QK_SOS_PLUGIN";

    @PluginMethod
    public void dispatch112(PluginCall call) {
        Log.d(TAG, "dispatch112 requested via Capacitor plugin");
        try {
            Intent intent = new Intent(Intent.ACTION_DIAL);
            intent.setData(Uri.parse("tel:112"));
            intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);

            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        } catch (Exception e) {
            Log.e(TAG, "Failed to dispatch 112 emergency call: " + e.getMessage(), e);
            call.reject("Emergency dialer failed: " + e.getMessage());
        }
    }

    /** contacts: [{name, phone}] - replaces what is stored. */
    @PluginMethod
    public void syncContacts(PluginCall call) {
        try {
            JSArray in = call.getArray("contacts");
            JSONArray out = new JSONArray();
            if (in != null) {
                for (int i = 0; i < in.length(); i++) {
                    JSONObject c = in.getJSONObject(i);
                    String phone = c.optString("phone", "").trim();
                    if (phone.isEmpty()) continue;
                    JSONObject o = new JSONObject();
                    o.put("name", c.optString("name", ""));
                    o.put("phone", phone);
                    out.put(o);
                }
            }
            prefs().edit().putString(SosCountdownActivity.KEY_CONTACTS, out.toString()).apply();
            JSObject res = new JSObject();
            res.put("saved", out.length());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("syncContacts failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void trigger(PluginCall call) {
        if (SosCountdownActivity.isActive()) {
            JSObject res = new JSObject();
            res.put("started", false);
            res.put("reason", "already_running");
            call.resolve(res);
            return;
        }
        try {
            // Also when QuietKeep is not on screen (Android 10+ silently ignores
            // a plain startActivity from the background): see SosLauncher.
            SosLauncher.Result r = SosLauncher.launch(getContext(), call.getString("source", "app"));
            JSObject res = new JSObject();
            res.put("started", r.started);
            res.put("shown_by", r.shownBy);
            res.put("foreground", r.foreground);
            res.put("full_screen_allowed", r.fullScreenAllowed);
            if (r.reason != null) res.put("reason", r.reason);
            res.put("countdown_ms", SosCountdownActivity.COUNTDOWN_MS);
            call.resolve(res);
        } catch (Exception e) {
            Log.e(TAG, "trigger failed", e);
            call.reject("SOS could not start: " + e.getMessage());
        }
    }

    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            call.resolve(stateObject());
        } else {
            requestPermissionForAlias("sms", call, "smsPermissionCallback");
        }
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        call.resolve(stateObject());
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject res = stateObject();
        res.put("contacts_saved", SosCountdownActivity.loadContacts(getContext()).size());
        res.put("running", SosCountdownActivity.isActive());
        call.resolve(res);
    }

    @PluginMethod
    public void journal(PluginCall call) {
        try {
            String raw = prefs().getString(SosCountdownActivity.KEY_JOURNAL, "[]");
            JSObject res = new JSObject();
            res.put("events", new JSArray(raw));
            call.resolve(res);
        } catch (Exception e) {
            call.reject("journal unreadable: " + e.getMessage());
        }
    }

    @PluginMethod
    public void tileStatus(PluginCall call) {
        JSObject res = new JSObject();
        res.put("supported", Build.VERSION.SDK_INT >= 33);
        res.put("added", tilePrefs().getBoolean(SosTileAdd.KEY_ADDED, false));
        res.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(res);
    }

    @PluginMethod
    public void addTile(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) {
            JSObject res = new JSObject();
            res.put("supported", false);
            res.put("result", "unsupported");
            res.put("added", tilePrefs().getBoolean(SosTileAdd.KEY_ADDED, false));
            call.resolve(res);
            return;
        }
        try {
            Context ctx = getContext();
            StatusBarManager sbm = ctx.getSystemService(StatusBarManager.class);
            if (sbm == null) {
                call.reject("status bar not available");
                return;
            }
            sbm.requestAddTileService(
                    new ComponentName(ctx, SosTileService.class),
                    "SOS",
                    Icon.createWithResource(ctx, R.drawable.ic_sos_tile),
                    ctx.getMainExecutor(),
                    code -> {
                        boolean added = SosTileAdd.isInPanel(code);
                        if (added) tilePrefs().edit().putBoolean(SosTileAdd.KEY_ADDED, true).apply();
                        JSObject res = new JSObject();
                        res.put("supported", true);
                        res.put("result", SosTileAdd.resultWord(code));
                        res.put("added", added);
                        call.resolve(res);
                    });
        } catch (Exception e) {
            Log.w(TAG, "could not ask to add the SOS tile: " + e.getMessage());
            call.reject("add tile failed: " + e.getMessage());
        }
    }

    private SharedPreferences tilePrefs() {
        return getContext().getSharedPreferences(SosTileAdd.PREFS, Context.MODE_PRIVATE);
    }

    private JSObject stateObject() {
        JSObject res = new JSObject();
        res.put("sms_permission", String.valueOf(getPermissionState("sms")).toLowerCase());
        return res;
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(SosCountdownActivity.PREFS, Context.MODE_PRIVATE);
    }
}
