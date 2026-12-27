package hadley.ecliptic;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

/** Keeps the app going while the mount or the camera is connected, also with the screen off. The Sun watch, tracking and picture series depend on it. */
public class KeepService extends Service {
    static volatile boolean wanted;
    private static boolean mount, camera, running, starting; private static String text = "";
    private PowerManager.WakeLock lock;

    /** Main thread only. */
    static void set(Context app, boolean m, boolean c, String t) {
        mount = m; camera = c; text = t; wanted = m || c;
        if (starting) return; // it looks at all of this once it is there
        if (!wanted) { app.stopService(new Intent(app, KeepService.class)); return; }
        if (running) { refresh(app); return; }
        try { app.startForegroundService(new Intent(app, KeepService.class)); starting = true; } catch (IllegalStateException e) { Log.w(Page.TAG, "not allowed to keep going now: " + e.getMessage()); }
    }
    static void refresh(Context app) { if (running) app.getSystemService(NotificationManager.class).notify(1, note(app)); }

    private static PendingIntent press(Context app, String what) { return PendingIntent.getService(app, what.hashCode(), new Intent(app, KeepService.class).setAction(what), PendingIntent.FLAG_IMMUTABLE); }
    private static PendingIntent open(Context app) { return PendingIntent.getActivity(app, 0, new Intent(app, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE); }
    private static Notification note(Context app) {
        app.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("going", "While connected", NotificationManager.IMPORTANCE_LOW));
        Notification.Builder b = new Notification.Builder(app, "going").setSmallIcon(R.drawable.note).setContentTitle("Hadley Ecliptic").setContentText(text).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open(app));
        if (mount) b.addAction(new Notification.Action.Builder(null, "STOP the mount", press(app, "stop")).build());
        if (camera && text.contains("aking")) b.addAction(new Notification.Action.Builder(null, "Stop taking pictures", press(app, "stopCamera")).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }
    /** For what needs a look at the telescope now. */
    static void alert(Context app, String title, String text) {
        NotificationManager m = app.getSystemService(NotificationManager.class);
        NotificationChannel c = new NotificationChannel("alerts", "Warnings", NotificationManager.IMPORTANCE_HIGH); c.enableVibration(true); m.createNotificationChannel(c);
        m.notify(title.hashCode(), new Notification.Builder(app, "alerts").setSmallIcon(R.drawable.note).setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open(app)).build());
    }

    @Override public void onCreate() { super.onCreate(); running = true; }
    @SuppressLint("WakelockTimeout") // it ends with the service, which ends with the connection
    @Override public int onStartCommand(Intent i, int flags, int id) {
        starting = false;
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, note(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE); else startForeground(1, note(this));
        String what = i == null ? null : i.getAction(); Page page = Page.now();
        if (what != null && page != null) page.event(what);
        if (page == null || !wanted) { stopSelf(); return START_NOT_STICKY; }
        if (lock == null) { lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HadleyEcliptic:connected"); lock.acquire(); }
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() { running = false; if (lock != null) lock.release(); lock = null; super.onDestroy(); }
    @Override public void onTaskRemoved(Intent i) { Page p = Page.now(); if (p != null) p.close(); else stopSelf(); }
    @Override public IBinder onBind(Intent i) { return null; }
}
