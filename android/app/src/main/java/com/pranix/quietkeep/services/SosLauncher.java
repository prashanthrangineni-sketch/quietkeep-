package com.pranix.quietkeep.services;

import android.app.ActivityManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.pranix.quietkeep.activities.SosCountdownActivity;

/**
 * Opens the SOS countdown screen, also when QuietKeep is NOT on screen.
 *
 * Since Android 10 an app in the background may not open a screen: the
 * startActivity() call returns normally and simply nothing appears. An SOS
 * said by voice while another app is open, or with the phone locked, was
 * therefore reported as "started" while no countdown ever showed and no SMS
 * was sent.
 *
 * So, the way Android intends (as AlarmReceiver does for reminders):
 *   1. a full-screen notification: with the phone locked or the screen off,
 *      Android opens the countdown itself; with the phone in use, a banner
 *      shows and tapping it opens the countdown;
 *   2. and the direct start as well, which works while QuietKeep is on screen.
 * The countdown is singleTop, so being asked twice shows one countdown.
 *
 * The result says honestly how it was shown, so the app can offer 112 when
 * neither way is possible (notifications turned off and the app in the
 * background).
 */
public final class SosLauncher {
    private static final String TAG = "QK_SOS_LAUNCH";
    public static final String CHANNEL_ID = "qk_sos";
    public static final int NOTIFICATION_ID = 7112;
    private static final long BANNER_TIMEOUT_MS = 2 * 60 * 1000;

    private SosLauncher() {}

    /** How the countdown was asked to show. */
    public static final class Result {
        public final boolean started;
        public final String shownBy;      // "screen" | "full_screen" | "banner" | "none"
        public final boolean foreground;
        public final boolean fullScreenAllowed;
        public final boolean notificationPosted;
        public final String reason;       // null when started

        Result(boolean started, String shownBy, boolean foreground, boolean fullScreenAllowed,
               boolean notificationPosted, String reason) {
            this.started = started; this.shownBy = shownBy; this.foreground = foreground;
            this.fullScreenAllowed = fullScreenAllowed; this.notificationPosted = notificationPosted;
            this.reason = reason;
        }
    }

    /**
     * What decides "started". Kept apart (pure) so it can be read and tested:
     * on screen, the direct start works; off screen, only a posted
     * notification can bring the countdown up.
     */
    public static String shownBy(boolean foreground, boolean notificationPosted, boolean fullScreenAllowed) {
        if (foreground) return "screen";
        if (!notificationPosted) return "none";
        return fullScreenAllowed ? "full_screen" : "banner";
    }

    public static Result launch(Context context, String source) {
        Context app = context.getApplicationContext() != null ? context.getApplicationContext() : context;
        Intent i = new Intent(app, SosCountdownActivity.class);
        i.putExtra(SosCountdownActivity.EXTRA_SOURCE, source == null ? "app" : source);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        boolean foreground = isForeground();
        boolean fullScreen = canUseFullScreenIntent(app);
        boolean posted = false;
        if (!foreground) posted = postNotification(app, i, fullScreen);

        boolean directOk = true;
        try {
            app.startActivity(i);
        } catch (Exception e) {
            directOk = false;
            Log.w(TAG, "direct start refused: " + e.getMessage());
        }

        String how = shownBy(foreground && directOk, posted, fullScreen);
        boolean started = !"none".equals(how);
        String reason = started ? null : (foreground ? "start_refused" : "blocked_in_background");
        Log.i(TAG, "SOS launch source=" + source + " shownBy=" + how + " fg=" + foreground
                + " fullScreen=" + fullScreen + " posted=" + posted);
        return new Result(started, how, foreground, fullScreen, posted, reason);
    }

    /** Called by the countdown screen once it is up: the banner is no longer needed. */
    public static void clearNotification(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) { }
    }

    private static boolean isForeground() {
        try {
            ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(info);
            return info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
        } catch (Exception e) {
            return false;   // unknown: post the notification too
        }
    }

    private static boolean canUseFullScreenIntent(Context context) {
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                return nm == null || nm.canUseFullScreenIntent();
            } catch (Exception e) {
                return false;
            }
        }
        return true;
    }

    private static boolean postNotification(Context context, Intent countdown, boolean fullScreen) {
        try {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "SOS", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Opens the SOS countdown when QuietKeep is not on screen");
                ch.enableVibration(true);
                ch.setVibrationPattern(new long[]{0, 300, 150, 300});
                ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                    : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getActivity(context, NOTIFICATION_ID, countdown, flags);
            NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL_ID)
                    .setContentTitle("SOS starting - tap to open")
                    .setContentText("QuietKeep will send your SOS SMS after a 10-second countdown.")
                    .setSmallIcon(android.R.drawable.ic_dialog_alert)
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setVibrate(new long[]{0, 300, 150, 300})
                    .setTimeoutAfter(BANNER_TIMEOUT_MS);
            if (fullScreen) b.setFullScreenIntent(pi, true);
            nm.notify(NOTIFICATION_ID, b.build());
            return true;
        } catch (Exception e) {
            Log.w(TAG, "could not post the SOS notification: " + e.getMessage());
            return false;
        }
    }
}
