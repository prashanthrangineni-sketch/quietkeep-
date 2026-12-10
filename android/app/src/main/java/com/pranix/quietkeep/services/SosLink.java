package com.pranix.quietkeep.services;

/**
 * Which links open the app's SOS screen.
 *
 * SAFETY RULE: help never sits behind a sign-in. A link to
 * https://quietkeep.com/emergency (a text from family, a QR card, the
 * "SOS" app shortcut) must open QuietKeep straight on the Emergency screen,
 * signed in or not. Capacitor always loads the home page on start and ignores
 * the link, so MainActivity asks this class which page to open instead.
 *
 * Pure (plain strings in, a URL or null out), so it is unit tested without a
 * phone: SosLinkTest.
 *
 * Only ?sos=1 is passed on (it makes the Emergency screen start finding the
 * location at once). Every other part of the link is dropped, so a link can
 * never steer the app anywhere but the Emergency screen.
 */
public final class SosLink {
    public static final String EMERGENCY_URL = "https://quietkeep.com/emergency";
    private static final String HOST = "quietkeep.com";

    private SosLink() {}

    /** The page to open for this link, or null when it is not an SOS link. */
    public static String pageFor(String action, String scheme, String host, String path, String query) {
        if (!"android.intent.action.VIEW".equals(action)) return null;
        if (!"https".equalsIgnoreCase(scheme)) return null;
        if (host == null) return null;
        String h = host.toLowerCase(java.util.Locale.ROOT);
        if (!h.equals(HOST) && !h.equals("www." + HOST)) return null;
        String p = path == null ? "" : path;
        if (!p.equals("/emergency") && !p.equals("/emergency/")) return null;
        return askedForSos(query) ? EMERGENCY_URL + "?sos=1" : EMERGENCY_URL;
    }

    static boolean askedForSos(String query) {
        if (query == null || query.isEmpty()) return false;
        for (String part : query.split("&")) {
            if (part.equals("sos=1")) return true;
        }
        return false;
    }
}
