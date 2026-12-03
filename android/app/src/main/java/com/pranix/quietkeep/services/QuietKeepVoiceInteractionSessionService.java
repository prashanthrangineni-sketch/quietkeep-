package com.pranix.quietkeep.services;

import android.os.Bundle;
import android.service.voice.VoiceInteractionSession;
import android.service.voice.VoiceInteractionSessionService;

/**
 * Android cleanup 1.4 (3 Dec 2026). Android only accepts an app as the phone's
 * assistant when its voice-interaction XML names a session service (this
 * class) and a recognition service (QuietKeepRecognitionService). Before
 * this, the manifest pointed the assistant XML under the wrong meta-data name
 * ("android.speech") and the XML named neither service, so QuietKeep could not
 * be picked in Settings -> Default apps -> Digital assistant.
 */
public class QuietKeepVoiceInteractionSessionService extends VoiceInteractionSessionService {
    @Override
    public VoiceInteractionSession onNewSession(Bundle args) {
        return new QuietKeepVoiceInteractionSession(this);
    }
}
