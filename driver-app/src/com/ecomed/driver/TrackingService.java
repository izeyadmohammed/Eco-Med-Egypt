package com.ecomed.driver;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONObject;

public class TrackingService extends Service {
  static final String CHANNEL = "tracking";
  static final String ACTION_STOP = "com.ecomed.driver.STOP";
  static final String ACTION_ARRIVED = "com.ecomed.driver.ARRIVED";
  private static final int NOTIF_ID = 1;

  private final Handler handler = new Handler(Looper.getMainLooper());
  private final SimpleDateFormat fmt = new SimpleDateFormat("HH:mm:ss", Locale.US);
  private SharedPreferences prefs;
  private LocationManager lm;
  private LocationListener listener;
  private Runnable keepalive;
  private volatile boolean posting;
  private int failCount;

  @Override public IBinder onBind(Intent intent) { return null; }

  @Override public void onCreate() {
    super.onCreate();
    prefs = getSharedPreferences(MainActivity.P_PREFS, MODE_PRIVATE);
    lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
  }

  @Override public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent != null && ACTION_STOP.equals(intent.getAction())) {
      String rid = prefs.getString(MainActivity.K_REQ, "");
      if (rid != null && !rid.isEmpty()) {
        prefs.edit().putString(MainActivity.K_NOSTART, rid).remove(MainActivity.K_REQ).apply();
      }
      shutdown("idle", null);
      return START_NOT_STICKY;
    }
    if (intent != null && ACTION_ARRIVED.equals(intent.getAction())) {
      shutdown("arrived", "تم تسجيل الوصول عند المستشفى وإيقاف التتبع");
      return START_NOT_STICKY;
    }
    final String reqId = prefs.getString(MainActivity.K_REQ, null);
    if (reqId == null || reqId.isEmpty()) {
      stopSelf();
      return START_NOT_STICKY;
    }
    createChannel();
    goForeground("جاري تجهيز التتبع…");

    if (Build.VERSION.SDK_INT >= 23
        && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
            != PackageManager.PERMISSION_GRANTED) {
      shutdown("error", "إذن الموقع غير ممنوح — افتح التطبيق وامنح الإذن");
      return START_NOT_STICKY;
    }

    listener = new LocationListener() {
      @Override public void onLocationChanged(Location loc) { postPoint(reqId, loc); }
      @Override public void onStatusChanged(String p, int s, Bundle b) {}
      @Override public void onProviderEnabled(String p) {}
      @Override public void onProviderDisabled(String p) {}
    };
    try {
      lm.requestLocationUpdates("gps", 4000, 4, listener, Looper.getMainLooper());
    } catch (Exception ignored) {}
    try {
      lm.requestLocationUpdates("network", 4000, 4, listener, Looper.getMainLooper());
    } catch (Exception ignored) {}

    keepalive = new Runnable() {
      @Override public void run() {
        Location best = null;
        for (String p : new String[] {"gps", "network"}) {
          try {
            Location l = lm.getLastKnownLocation(p);
            if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
          } catch (Exception ignored) {}
        }
        if (best != null) postPoint(reqId, best);
        handler.postDelayed(this, 15000);
      }
    };
    handler.postDelayed(keepalive, 6000);

    setState("active", null);
    updateNotif("التتبع يعمل — بانتظار أول نقطة");
    return START_STICKY;
  }

  private void postPoint(final String reqId, final Location loc) {
    if (posting) return;
    posting = true;
    new Thread(new Runnable() {
      @Override public void run() {
        String cookie = prefs.getString(MainActivity.K_COOKIE, null);
        Float speed = loc.hasSpeed() ? loc.getSpeed() : null;
        Float heading = loc.hasBearing() ? loc.getBearing() : null;
        Float accuracy = loc.hasAccuracy() ? loc.getAccuracy() : null;
        final Api.Result r = Api.postPoint(cookie, reqId,
            loc.getLatitude(), loc.getLongitude(), speed, heading, accuracy);
        handler.post(new Runnable() {
          @Override public void run() { handleResult(r); }
        });
      }
    }).start();
  }

  private void handleResult(Api.Result r) {
    posting = false;
    if (r.code == 200) {
      failCount = 0;
      JSONObject j = r.json();
      long dist = j.has("distance_m") ? j.optLong("distance_m", -1) : -1;
      String last = fmt.format(new Date());
      prefs.edit()
          .putString(MainActivity.K_LAST, last)
          .putLong(MainActivity.K_DIST, dist)
          .apply();
      JSONObject arrived = j.optJSONObject("auto_arrived");
      if (arrived != null) {
        shutdown("arrived", "تم تسجيل الوصول تلقائياً على بعد "
            + arrived.optLong("distance_m", 0) + " متر من المستشفى");
      } else {
        updateNotif("التتبع يعمل — آخر إرسال " + last);
      }
    } else if (r.code == 409 || r.code == 403 || r.code == 404) {
      String msg = Api.errorFrom(r);
      if (msg.contains("وصلت")) {
        shutdown("arrived", msg);
      } else {
        shutdown("error", msg);
      }
    } else {
      failCount++;
      if (failCount >= 3) {
        updateNotif(r.code == -1
            ? "لا يوجد اتصال بالإنترنت — سيستمر المحاولة"
            : "مشكلة في الاتصال بالخادم — سيستمر المحاولة");
      }
    }
  }

  private void setState(String state, String msg) {
    SharedPreferences.Editor ed = prefs.edit().putString(MainActivity.K_STATE, state);
    if (msg != null) ed.putString(MainActivity.K_MSG, msg); else ed.remove(MainActivity.K_MSG);
    ed.apply();
  }

  private void shutdown(String state, String msg) {
    try { if (listener != null) lm.removeUpdates(listener); } catch (Exception ignored) {}
    if (keepalive != null) handler.removeCallbacks(keepalive);
    setState(state, msg);
    if ("arrived".equals(state)) {
      updateNotif("وصلت الشحنة — تم إيقاف التتبع");
      handler.postDelayed(new Runnable() {
        @Override public void run() { stopForeground(true); stopSelf(); }
      }, 4000);
    } else {
      stopForeground(true);
      stopSelf();
    }
  }

  private void createChannel() {
    if (Build.VERSION.SDK_INT >= 26) {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      NotificationChannel ch = new NotificationChannel(CHANNEL, "تتبع الرحلات",
          NotificationManager.IMPORTANCE_LOW);
      nm.createNotificationChannel(ch);
    }
  }

  private void goForeground(String text) {
    startForeground(NOTIF_ID, buildNotif(text));
  }

  private void updateNotif(String text) {
    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    nm.notify(NOTIF_ID, buildNotif(text));
  }

  private Notification buildNotif(String text) {
    Intent open = new Intent(this, MainActivity.class);
    PendingIntent pi = PendingIntent.getActivity(this, 0, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    Intent stopI = new Intent(this, TrackingService.class);
    stopI.setAction(ACTION_STOP);
    PendingIntent stopPi = PendingIntent.getService(this, 1, stopI,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

    Notification.Builder b = Build.VERSION.SDK_INT >= 26
        ? new Notification.Builder(this, CHANNEL)
        : new Notification.Builder(this);
    b.setSmallIcon(R.drawable.icon)
        .setContentTitle("Eco Med — تتبع الرحلة")
        .setContentText(text)
        .setOngoing(true)
        .setContentIntent(pi)
        .addAction(0, "إيقاف التتبع", stopPi);
    return b.build();
  }

  @Override public void onDestroy() {
    try { if (listener != null) lm.removeUpdates(listener); } catch (Exception ignored) {}
    if (keepalive != null) handler.removeCallbacks(keepalive);
    super.onDestroy();
  }
}
