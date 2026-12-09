package com.pranix.quietkeep.plugins;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import com.pranix.quietkeep.services.ReplyAudioRoute;

/**
 * V1 (3 Dec 2026): Aaria's replies play as media audio on Bluetooth earbuds,
 * not as a phone call. See {@link ReplyAudioRoute} for why and what is decided.
 *
 * From the page (src/lib/audio-route.js):
 *   prepare()  - the microphone has closed and a reply is coming: leave the
 *                call channel now, so the earbuds have time to switch to media
 *                before the first word.
 *   forReply() - the reply starts playing: the same, plus short audio focus
 *                with USAGE_MEDIA / CONTENT_TYPE_SPEECH (music ducks under her).
 *   done()     - the reply finished: give the focus back.
 * Focus is always given back after 60 s even if done() never comes, so music
 * can never stay ducked.
 *
 * The microphone is NOT moved here. Aaria only speaks when she is not
 * listening (T37), and when she listens again the WebView sets up its own
 * microphone route exactly as before.
 */
@CapacitorPlugin(name = "AudioRoute")
public class AudioRoutePlugin extends Plugin {

    private static final String TAG = "QK_AUDIO_ROUTE";
    private static final long FOCUS_SAFETY_MS = 60_000L;

    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioFocusRequest focusRequest = null;      // API 26+
    private AudioManager.OnAudioFocusChangeListener legacyListener = null;
    private final Runnable focusSafety = this::abandonFocus;

    private AudioManager am() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    static AudioAttributes replyAttributes() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
    }

    /** Is a Bluetooth output that can play media (not only calls) connected? */
    static boolean mediaBluetoothConnected(AudioManager am) {
        if (am == null) return false;
        try {
            for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                int t = d.getType();
                if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return true;
                if (Build.VERSION.SDK_INT >= 31
                        && (t == AudioDeviceInfo.TYPE_BLE_HEADSET || t == AudioDeviceInfo.TYPE_BLE_SPEAKER)) return true;
            }
        } catch (Exception e) {
            Log.w(TAG, "device list failed: " + e.getMessage());
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    static boolean onCallChannel(AudioManager am) {
        if (am == null) return false;
        try {
            if (am.isBluetoothScoOn()) return true;
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo dev = am.getCommunicationDevice();
                return dev != null && dev.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO;
            }
        } catch (Exception ignored) { }
        return false;
    }

    /** Apply the plan. Returns what happened, for the page's log line. Never throws. */
    @SuppressWarnings("deprecation")
    private JSObject route() {
        JSObject out = new JSObject();
        AudioManager am = am();
        if (am == null) { out.put("changed", false); out.put("reason", "no_audio_manager"); return out; }
        ReplyAudioRoute.Plan plan = ReplyAudioRoute.decide(mediaBluetoothConnected(am), am.getMode(), onCallChannel(am));
        try {
            if (plan.leaveCallChannel) {
                if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
                am.stopBluetoothSco();
                am.setBluetoothScoOn(false);
            }
            if (plan.setModeNormal) am.setMode(AudioManager.MODE_NORMAL);
        } catch (Exception e) {
            Log.w(TAG, "route change failed: " + e.getMessage());
        }
        out.put("changed", plan.changesAnything());
        out.put("reason", plan.reason);
        if (plan.changesAnything()) Log.i(TAG, "reply audio -> media (" + plan.reason + ")");
        return out;
    }

    @SuppressWarnings("deprecation")
    private void requestFocus() {
        AudioManager am = am();
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                if (focusRequest == null) {
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                            .setAudioAttributes(replyAttributes())
                            .setOnAudioFocusChangeListener(c -> { })
                            .build();
                }
                am.requestAudioFocus(focusRequest);
            } else {
                if (legacyListener == null) legacyListener = c -> { };
                am.requestAudioFocus(legacyListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
            main.removeCallbacks(focusSafety);
            main.postDelayed(focusSafety, FOCUS_SAFETY_MS);
        } catch (Exception e) {
            Log.w(TAG, "focus request failed: " + e.getMessage());
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonFocus() {
        main.removeCallbacks(focusSafety);
        AudioManager am = am();
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                if (focusRequest != null) am.abandonAudioFocusRequest(focusRequest);
            } else if (legacyListener != null) {
                am.abandonAudioFocus(legacyListener);
            }
        } catch (Exception ignored) { }
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        call.resolve(route());
    }

    @PluginMethod
    public void forReply(PluginCall call) {
        JSObject out = route();
        requestFocus();
        call.resolve(out);
    }

    @PluginMethod
    public void done(PluginCall call) {
        abandonFocus();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        abandonFocus();
        super.handleOnDestroy();
    }
}
