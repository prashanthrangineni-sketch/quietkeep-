package com.pranix.quietkeep.services;

import android.app.KeyguardManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import android.util.Log;

import com.pranix.quietkeep.activities.SosCountdownActivity;

/**
 * "SOS" tile in the phone's quick-settings panel (swipe down from the top),
 * which the person can also reach from the LOCK SCREEN.
 *
 * SAFETY RULE: help never sits behind a sign-in or a fingerprint. The tile
 * needs neither: it starts the same ten-second countdown + SMS as every other
 * SOS (SosCountdownActivity, which shows over the lock screen).
 *
 *  - Phone locked: SosLauncher posts the full-screen SOS notification, which
 *    Android opens over the lock screen by itself. Starting a screen straight
 *    from a tile would first ask the person to unlock, so it is not used here.
 *  - Phone unlocked: the countdown opens at once and the panel closes.
 *
 * Android does not let an app put its own button on the lock screen itself;
 * the quick-settings tile is the way Android offers.
 */
public class SosTileService extends TileService {
    private static final String TAG = "QK_SOS_TILE";

    // Remember whether the tile is in the panel, so the app stops offering to
    // add it once it is there (SOSPlugin.tileStatus).
    @Override
    public void onTileAdded() {
        super.onTileAdded();
        markAdded(true);
    }

    @Override
    public void onTileRemoved() {
        super.onTileRemoved();
        markAdded(false);
    }

    private void markAdded(boolean added) {
        try {
            getSharedPreferences(SosTileAdd.PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean(SosTileAdd.KEY_ADDED, added).apply();
        } catch (Exception e) {
            Log.w(TAG, "could not remember the tile state: " + e.getMessage());
        }
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        // Only a tile that is in the panel is ever listened to.
        markAdded(true);
        Tile tile = getQsTile();
        if (tile == null) return;
        tile.setLabel("SOS");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) tile.setSubtitle("Emergency");
        tile.setState(Tile.STATE_ACTIVE);
        tile.updateTile();
    }

    @Override
    public void onClick() {
        super.onClick();
        boolean locked = isLocked() || keyguardLocked();
        if (locked) {
            SosLauncher.Result r = SosLauncher.launch(this, "quick_tile_locked");
            Log.i(TAG, "tile SOS while locked: shownBy=" + r.shownBy + " reason=" + r.reason);
            return;
        }
        Intent i = new Intent(this, SosCountdownActivity.class);
        i.putExtra(SosCountdownActivity.EXTRA_SOURCE, "quick_tile");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                PendingIntent pi = PendingIntent.getActivity(this, 7113, i,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                startActivityAndCollapse(pi);
            } else {
                startActivityAndCollapseCompat(i);
            }
        } catch (Exception e) {
            // Never leave the person with nothing: fall back to the launcher,
            // which also posts the SOS notification.
            Log.w(TAG, "tile could not open the countdown, using the notification: " + e.getMessage());
            SosLauncher.launch(this, "quick_tile");
        }
    }

    @SuppressWarnings("deprecation")
    private void startActivityAndCollapseCompat(Intent i) {
        startActivityAndCollapse(i);
    }

    private boolean keyguardLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception e) {
            return false;
        }
    }
}
