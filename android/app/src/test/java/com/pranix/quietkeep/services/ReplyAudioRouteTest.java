package com.pranix.quietkeep.services;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** V1: replies go to media on Bluetooth earbuds, and nothing changes without them. */
public class ReplyAudioRouteTest {

    private static final int MODE_IN_COMMUNICATION = 3;   // android.media.AudioManager
    private static final int MODE_IN_CALL = 2;

    @Test
    public void earbudsOnTheCallChannel_leaveItAndGoNormal() {
        ReplyAudioRoute.Plan p = ReplyAudioRoute.decide(true, MODE_IN_COMMUNICATION, true);
        assertTrue(p.leaveCallChannel);
        assertTrue(p.setModeNormal);
        assertEquals("to_media", p.reason);
    }

    @Test
    public void earbudsWithCommunicationModeButNoSco_onlyModeChanges() {
        ReplyAudioRoute.Plan p = ReplyAudioRoute.decide(true, MODE_IN_COMMUNICATION, false);
        assertFalse(p.leaveCallChannel);
        assertTrue(p.setModeNormal);
    }

    @Test
    public void earbudsAlreadyOnMedia_nothingChanges() {
        ReplyAudioRoute.Plan p = ReplyAudioRoute.decide(true, ReplyAudioRoute.MODE_NORMAL, false);
        assertFalse(p.changesAnything());
        assertEquals("already_media", p.reason);
    }

    @Test
    public void noBluetooth_nothingIsTouched() {
        ReplyAudioRoute.Plan p = ReplyAudioRoute.decide(false, MODE_IN_COMMUNICATION, false);
        assertFalse(p.changesAnything());
        assertEquals("no_media_bluetooth", p.reason);
    }

    @Test
    public void callOnlyHeadset_nothingIsTouched() {
        // A headset that can only do calls (no A2DP): taking SCO away would leave
        // no Bluetooth route at all, so the reply stays where it is.
        ReplyAudioRoute.Plan p = ReplyAudioRoute.decide(false, MODE_IN_COMMUNICATION, true);
        assertFalse(p.changesAnything());
    }

    @Test
    public void realPhoneCallOrRinging_isNeverTouched() {
        assertFalse(ReplyAudioRoute.decide(true, MODE_IN_CALL, true).changesAnything());
        assertEquals("phone_busy", ReplyAudioRoute.decide(true, MODE_IN_CALL, true).reason);
        assertFalse(ReplyAudioRoute.decide(true, 1 /* MODE_RINGTONE */, false).changesAnything());
    }
}
