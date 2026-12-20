package net.lowvisibility.runa;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;

// Держит руну живой, пока она нужна: Tor, дорожки и опрос почты идут и при закрытом окне — так не видно, когда ты сел писать.
public final class TorService extends Service {
    static final String QUIT = "net.lowvisibility.runa.QUIT";

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        RunaApp app = (RunaApp) getApplication();
        if (intent != null && QUIT.equals(intent.getAction())) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            app.quit();
            return START_NOT_STICKY;
        }
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent quit = PendingIntent.getService(this, 1, new Intent(this, TorService.class).setAction(QUIT), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, RunaApp.CH_BG)
            .setSmallIcon(R.drawable.ic_note).setContentTitle("runa").setContentText("работает в фоне через tor")
            .setOngoing(true).setVisibility(Notification.VISIBILITY_SECRET).setContentIntent(open)
            .addAction(new Notification.Action.Builder(null, "выйти совсем", quit).build()).build();
        startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        app.startTor();
        return START_STICKY;
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
