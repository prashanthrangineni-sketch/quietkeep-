package com.pranix.quietkeep;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;

import com.pranix.quietkeep.activities.SosCountdownActivity;
import com.pranix.quietkeep.services.SosLauncher;

import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * SOS when QuietKeep is not on screen, on a real Android system.
 *
 * Since Android 10 a plain startActivity from the background shows nothing,
 * and the SOS used to report "started" anyway. This starts the SOS with no
 * QuietKeep screen open (as the voice SOS does) and checks that the countdown
 * really comes up, on screen or as the SOS notification that opens it, and
 * that "started" matches what happened.
 *
 * No contacts are saved on the test phone, so the countdown can never send an
 * SMS; the screen is closed again at the end.
 */
@RunWith(AndroidJUnit4.class)
public class SosLauncherTest {
    private static final String TAG = "QK_SOS_TEST";

    @Test
    public void shownByIsHonest() {
        assertEquals("screen", SosLauncher.shownBy(true, false, false));
        assertEquals("full_screen", SosLauncher.shownBy(false, true, true));
        assertEquals("banner", SosLauncher.shownBy(false, true, false));
        assertEquals("none", SosLauncher.shownBy(false, false, true));
    }

    @Test
    public void sosFromTheBackgroundReallyShows() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        // No contacts on this phone: the countdown cannot send anything.
        ctx.getSharedPreferences(SosCountdownActivity.PREFS, Context.MODE_PRIVATE).edit()
                .remove(SosCountdownActivity.KEY_CONTACTS).commit();
        if (Build.VERSION.SDK_INT >= 33) {
            InstrumentationRegistry.getInstrumentation().getUiAutomation()
                    .grantRuntimePermission(ctx.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }

        SosLauncher.Result r = SosLauncher.launch(ctx, "test");
        Log.i(TAG, "started=" + r.started + " shownBy=" + r.shownBy + " fg=" + r.foreground
                + " fullScreen=" + r.fullScreenAllowed + " posted=" + r.notificationPosted + " reason=" + r.reason);
        assertTrue("SOS must start with notifications allowed: " + r.reason, r.started);

        // Within 5 s: the countdown is on screen, or its notification is up.
        boolean screen = false, banner = false;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        for (int i = 0; i < 50 && !screen && !banner; i++) {
            Thread.sleep(100);
            screen = SosCountdownActivity.isActive();
            for (StatusBarNotification n : nm.getActiveNotifications()) {
                if (n.getId() == SosLauncher.NOTIFICATION_ID) banner = true;
            }
        }
        Log.i(TAG, "countdown on screen=" + screen + " notification up=" + banner);
        assertTrue("started=true but neither the countdown nor its notification appeared", screen || banner);
        if ("screen".equals(r.shownBy)) assertTrue("reported on screen, but no countdown", screen);
        if (!"screen".equals(r.shownBy)) assertTrue("reported " + r.shownBy + ", but no notification", banner || screen);
    }

    @After
    public void closeTheCountdown() {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            List<Activity> open = new ArrayList<>();
            for (Stage s : new Stage[]{Stage.RESUMED, Stage.PAUSED, Stage.STARTED, Stage.CREATED, Stage.STOPPED}) {
                Collection<Activity> a = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(s);
                if (a != null) open.addAll(a);
            }
            for (Activity a : open) if (a instanceof SosCountdownActivity) a.finish();
        });
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        SosLauncher.clearNotification(ctx);
    }
}
