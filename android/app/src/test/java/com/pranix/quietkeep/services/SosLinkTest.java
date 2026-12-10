package com.pranix.quietkeep.services;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** quietkeep.com/emergency opens the SOS screen, and nothing else does. */
public class SosLinkTest {
    private static final String VIEW = "android.intent.action.VIEW";

    @Test public void emergencyLinkOpensTheEmergencyScreen() {
        assertEquals("https://quietkeep.com/emergency", SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency", null));
        assertEquals("https://quietkeep.com/emergency", SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency/", ""));
        assertEquals("https://quietkeep.com/emergency", SosLink.pageFor(VIEW, "HTTPS", "WWW.QuietKeep.com", "/emergency", null));
    }

    @Test public void sosFlagIsKeptEverythingElseDropped() {
        assertEquals("https://quietkeep.com/emergency?sos=1", SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency", "sos=1"));
        assertEquals("https://quietkeep.com/emergency?sos=1", SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency", "a=b&sos=1"));
        assertEquals("https://quietkeep.com/emergency", SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency", "next=https://evil.example&sos=2"));
    }

    @Test public void otherLinksAreNotSosLinks() {
        assertNull(SosLink.pageFor(VIEW, "https", "quietkeep.com", "/dashboard", null));
        assertNull(SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency-contacts", null));
        assertNull(SosLink.pageFor(VIEW, "https", "quietkeep.com", "/emergency/x", null));
        assertNull(SosLink.pageFor(VIEW, "http", "quietkeep.com", "/emergency", null));
        assertNull(SosLink.pageFor(VIEW, "https", "evil.com", "/emergency", null));
        assertNull(SosLink.pageFor(VIEW, "https", "quietkeep.com.evil.com", "/emergency", null));
        assertNull(SosLink.pageFor(VIEW, "https", null, "/emergency", null));
        assertNull(SosLink.pageFor("android.intent.action.MAIN", "https", "quietkeep.com", "/emergency", null));
        assertNull(SosLink.pageFor(null, null, null, null, null));
    }
}
