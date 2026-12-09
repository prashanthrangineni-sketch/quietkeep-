package com.pranix.quietkeep.services;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.service.voice.VoiceInteractionSession;
import android.util.Log;

import com.pranix.quietkeep.MainActivity;

/**
 * What happens when the person invokes QuietKeep as the phone's assistant
 * (long-press power / home, or the assistant gesture): open QuietKeep and tell
 * Aaria to listen. It reuses the same "talk to Aaria" action the home-screen
 * widget sends (MainActivity.ACTION_VOICE_MIC_TAP), so there is one path for
 * "the person wants to talk", not two. No microphone is opened here; the app
 * opens it in the foreground, after the person asked.
 */
public class QuietKeepVoiceInteractionSession extends VoiceInteractionSession {
    private static final String TAG = "QK_ASSISTANT_SESSION";
    static final String ACTION_VOICE_MIC_TAP = "ACTION_VOICE_MIC_TAP";

    public QuietKeepVoiceInteractionSession(Context context) {
        super(context);
    }

    @Override
    public void onShow(Bundle args, int showFlags) {
        super.onShow(args, showFlags);
        try {
            Intent intent = new Intent(getContext(), MainActivity.class);
            intent.setAction(ACTION_VOICE_MIC_TAP);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startAssistantActivity(intent);
            Log.d(TAG, "assistant invoked: opening QuietKeep to listen");
        } catch (Exception e) {
            Log.w(TAG, "could not open QuietKeep from the assistant: " + e.getMessage());
        }
        hide();
    }
}
