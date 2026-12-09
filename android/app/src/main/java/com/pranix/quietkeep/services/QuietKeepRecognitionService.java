package com.pranix.quietkeep.services;

import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.os.RemoteException;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;
import android.util.Log;

import java.util.List;

/**
 * The speech-recognition service Android requires next to an assistant.
 *
 * When a person picks an app as their digital assistant, Android also makes
 * that app's recognition service the phone's default voice input. If this
 * service did nothing, every other app's microphone button (keyboard voice
 * typing, search boxes) would break the moment QuietKeep became the
 * assistant. So it hands each request on to another recognizer already on the
 * phone (Google's when present, else the first other one found) and passes the
 * results straight back. QuietKeep itself does not use this path, keeps
 * nothing, and sends nothing anywhere.
 */
public class QuietKeepRecognitionService extends RecognitionService {
    private static final String TAG = "QK_RECOGNITION";
    private static final String GOOGLE_PACKAGE = "com.google.android.googlequicksearchbox";

    private SpeechRecognizer delegate;

    /** Another app's recognition service, never this one. Null if none. */
    static ComponentName pickDelegate(String ownPackage, List<ResolveInfo> found) {
        if (found == null) return null;
        ComponentName first = null;
        for (ResolveInfo ri : found) {
            if (ri == null || ri.serviceInfo == null) continue;
            String pkg = ri.serviceInfo.packageName;
            if (pkg == null || pkg.equals(ownPackage)) continue;
            ComponentName c = new ComponentName(pkg, ri.serviceInfo.name);
            if (GOOGLE_PACKAGE.equals(pkg)) return c;
            if (first == null) first = c;
        }
        return first;
    }

    private SpeechRecognizer createDelegate() {
        PackageManager pm = getPackageManager();
        List<ResolveInfo> found = pm.queryIntentServices(
            new Intent(RecognitionService.SERVICE_INTERFACE), 0);
        ComponentName target = pickDelegate(getPackageName(), found);
        if (target == null) return null;
        return SpeechRecognizer.createSpeechRecognizer(this, target);
    }

    @Override
    protected void onStartListening(Intent recognizerIntent, Callback callback) {
        releaseDelegate();
        try {
            delegate = createDelegate();
        } catch (Exception e) {
            Log.w(TAG, "no delegate recognizer: " + e.getMessage());
            delegate = null;
        }
        if (delegate == null) {
            safeError(callback, SpeechRecognizer.ERROR_CLIENT);
            return;
        }
        delegate.setRecognitionListener(new Forwarder(callback));
        delegate.startListening(recognizerIntent);
    }

    @Override
    protected void onStopListening(Callback callback) {
        if (delegate != null) delegate.stopListening();
    }

    @Override
    protected void onCancel(Callback callback) {
        if (delegate != null) delegate.cancel();
        releaseDelegate();
    }

    @Override
    public void onDestroy() {
        releaseDelegate();
        super.onDestroy();
    }

    private void releaseDelegate() {
        if (delegate != null) {
            try { delegate.destroy(); } catch (Exception ignored) {}
            delegate = null;
        }
    }

    private static void safeError(Callback cb, int code) {
        try { cb.error(code); } catch (RemoteException ignored) {}
    }

    /** Passes every event from the delegate recognizer back to the caller. */
    private static final class Forwarder implements RecognitionListener {
        private final Callback cb;
        Forwarder(Callback cb) { this.cb = cb; }

        @Override public void onReadyForSpeech(Bundle params) { try { cb.readyForSpeech(params); } catch (RemoteException ignored) {} }
        @Override public void onBeginningOfSpeech() { try { cb.beginningOfSpeech(); } catch (RemoteException ignored) {} }
        @Override public void onRmsChanged(float rmsdB) { try { cb.rmsChanged(rmsdB); } catch (RemoteException ignored) {} }
        @Override public void onBufferReceived(byte[] buffer) { try { cb.bufferReceived(buffer); } catch (RemoteException ignored) {} }
        @Override public void onEndOfSpeech() { try { cb.endOfSpeech(); } catch (RemoteException ignored) {} }
        @Override public void onError(int error) { safeError(cb, error); }
        @Override public void onResults(Bundle results) { try { cb.results(results); } catch (RemoteException ignored) {} }
        @Override public void onPartialResults(Bundle partialResults) { try { cb.partialResults(partialResults); } catch (RemoteException ignored) {} }
        @Override public void onEvent(int eventType, Bundle params) { }
    }
}
