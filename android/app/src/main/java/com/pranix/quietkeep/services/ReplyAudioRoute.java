package com.pranix.quietkeep.services;

/**
 * V1 (3 Dec 2026): with Bluetooth earbuds connected, Aaria's replies must play
 * as MEDIA (A2DP: full quality, media volume, loud) and not as a phone call
 * (SCO / hands-free: narrow, quiet, "call" sound).
 *
 * WHY THEY PLAYED AS A CALL
 * The streaming listener opens the microphone in the WebView with echo
 * cancellation on (src/lib/listen-stream.js). Chromium treats that as a voice
 * call: it switches the phone to MODE_IN_COMMUNICATION and, when a Bluetooth
 * headset is connected and the app holds the Bluetooth permission (QuietKeep
 * does, for the car OBD reader), starts Bluetooth SCO. Anything played while
 * that is still on - the thinking sound, the reply - goes down the call
 * channel. Chromium only undoes it when its last microphone stream closes,
 * and not always before the reply starts.
 *
 * WHAT THIS DECIDES (pure, unit-tested; AudioRoutePlugin applies it)
 * Only when a media-capable Bluetooth output (A2DP, or LE audio) is connected:
 *   - leave the call channel: stop SCO / clear the communication device
 *   - put the phone back in MODE_NORMAL
 * Nothing else changes. No Bluetooth, or a headset that can only do calls:
 * nothing is touched (the reply plays exactly as before). The microphone is
 * not changed here: the next time Aaria listens, Chromium sets up its own
 * route again, exactly as it does today.
 */
public final class ReplyAudioRoute {

    private ReplyAudioRoute() {}

    /** android.media.AudioManager.MODE_NORMAL, copied so this class stays pure. */
    public static final int MODE_NORMAL = 0;
    /** android.media.AudioManager.MODE_IN_COMMUNICATION (what Chromium sets for the microphone). */
    public static final int MODE_IN_COMMUNICATION = 3;

    public static final class Plan {
        public final boolean leaveCallChannel;
        public final boolean setModeNormal;
        public final String reason;

        Plan(boolean leaveCallChannel, boolean setModeNormal, String reason) {
            this.leaveCallChannel = leaveCallChannel;
            this.setModeNormal = setModeNormal;
            this.reason = reason;
        }

        public boolean changesAnything() { return leaveCallChannel || setModeNormal; }
    }

    /**
     * @param mediaBtOutput   an A2DP / LE-audio output is connected (earbuds that can play media)
     * @param mode            AudioManager.getMode()
     * @param scoOn           Bluetooth SCO is on (isBluetoothScoOn), or the communication device is a Bluetooth headset
     */
    public static Plan decide(boolean mediaBtOutput, int mode, boolean scoOn) {
        if (!mediaBtOutput) return new Plan(false, false, "no_media_bluetooth");
        // A real phone call (IN_CALL), ringing, call screening or redirect: never touched.
        if (mode != MODE_NORMAL && mode != MODE_IN_COMMUNICATION) return new Plan(false, false, "phone_busy");
        boolean leave = scoOn;
        boolean normal = mode != MODE_NORMAL;
        if (!leave && !normal) return new Plan(false, false, "already_media");
        return new Plan(leave, normal, "to_media");
    }
}
