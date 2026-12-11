package com.pranix.quietkeep.services;

/**
 * What came back from asking Android to add the SOS quick-settings tile
 * (StatusBarManager.requestAddTileService, Android 13+), as a plain word the
 * app screen understands. Pure, so it is unit tested without a phone:
 * SosTileAddTest.
 *
 * Android's numbers (android.app.StatusBarManager):
 *   2 TILE_ADD_REQUEST_RESULT_TILE_ADDED
 *   1 TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED
 *   0 TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED   (the person said no)
 *   anything else is an error (for example the app was not on screen).
 */
public final class SosTileAdd {
    public static final String PREFS = "qk_sos_tile";
    public static final String KEY_ADDED = "added";

    private SosTileAdd() {}

    public static String resultWord(int code) {
        switch (code) {
            case 2: return "added";
            case 1: return "already_added";
            case 0: return "not_added";
            default: return "error_" + code;
        }
    }

    /** Is the tile in the panel after this answer? */
    public static boolean isInPanel(int code) {
        return code == 1 || code == 2;
    }
}
