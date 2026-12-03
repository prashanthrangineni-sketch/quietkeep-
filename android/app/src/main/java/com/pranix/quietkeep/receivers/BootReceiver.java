package com.pranix.quietkeep.receivers;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * BootReceiver — puts QuietKeep's alarms and reminders back after a reboot.
 *
 * Android cleanup 1.3 (3 Dec 2026): this receiver used to restart the old
 * VoiceService after every reboot, which opened the microphone without the
 * person touching the app. That service is retired: hands-free "Aaria" is the
 * Aaria Edge listener now, and it has its own boot handling that respects the
 * person's consent (com.pranix.aariaedge.BootReceiver). So nothing here starts
 * the microphone any more. Reminder and alarm rescheduling is unchanged.
 *
 * The old "voice_service_active" flag is cleared so no older code path can
 * read it as a request to bring the service back.
 */
public class BootReceiver extends BroadcastReceiver {

    private static final String TAG        = "QK_BOOT";
    private static final String PREFS_NAME = "QuietKeepPrefs";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;

        // Restore scheduled alarms and reminders.
        try {
            com.pranix.quietkeep.services.ReminderAlarmManager.restoreAlarms(context);
        } catch (Exception e) {
            Log.e(TAG, "BootReceiver: Failed to restore alarms: " + e.getMessage());
        }

        // The old voice service is never restarted from boot (see above).
        try {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putBoolean("voice_service_active", false).apply();
        } catch (Exception e) {
            Log.w(TAG, "BootReceiver: could not clear voice_service_active: " + e.getMessage());
        }
        Log.d(TAG, "BootReceiver: alarms restored; microphone left off");
    }
}
