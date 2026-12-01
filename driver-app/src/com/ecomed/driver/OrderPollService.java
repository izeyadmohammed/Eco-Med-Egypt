package com.ecomed.driver;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

// تنبيه السائق بالطلبات الجديدة حتى لو التطبيق مقفول:
// JobScheduler دوري كل 15 دقيقة (أقل فترة يسمح بها أندرويد للمهام الدورية)
// يفحص الطلبات ويطلق إشعاراً محلياً عند وجود طلب جديد أو إلغاء شحنة مسندة إليه.
// لا يحتاج أي حساب خارجي (بدون Firebase) — يعتمد على نفس جلسة التطبيق.
public class OrderPollService extends JobService {
  static final int JOB_ID = 1001;
  static final String CHANNEL = "orders";
  static final int ID_NEW = 2001;
  static final int ID_CANCEL = 2002;
  static final int ID_AUTH = 2003;

  static final String K_ENABLED = "notif_enabled";
  static final String K_SEEDED = "notif_seeded";
  static final String K_SEEN = "notif_seen_pending";
  static final String K_MINE = "notif_mine";
  static final String K_AUTHWARN = "notif_authwarn";
  static final String K_UID = "user_id";

  @Override public boolean onStartJob(final JobParameters params) {
    new Thread(new Runnable() {
      @Override public void run() {
        boolean ok = poll(OrderPollService.this);
        jobFinished(params, !ok);
      }
    }).start();
    return true;
  }

  @Override public boolean onStopJob(JobParameters params) {
    return true; // أعد المحاولة لاحقاً لو النظام قطع المهمة
  }

  static void schedule(Context c) {
    JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (js == null) return;
    JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(c, OrderPollService.class))
        .setPeriodic(15 * 60 * 1000L)
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPersisted(true)
        .build();
    js.schedule(job);
  }

  static void cancel(Context c) {
    JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (js != null) js.cancel(JOB_ID);
  }

  // true = الفحص تم (أو غير مطلوب)، false = مشكلة شبكة تستحق إعادة المحاولة
  static boolean poll(Context c) {
    SharedPreferences prefs = c.getSharedPreferences(MainActivity.P_PREFS, Context.MODE_PRIVATE);
    if (!prefs.getBoolean(K_ENABLED, true)) return true;
    String cookie = prefs.getString(MainActivity.K_COOKIE, null);
    if (cookie == null || cookie.isEmpty()) return true;

    Api.Result r = Api.requests(cookie);
    if (r.code == -1) return false;
    if (r.code == 401 || r.code == 403) {
      if (!prefs.getBoolean(K_AUTHWARN, false)) {
        notifyUser(c, ID_AUTH, "انتهت الجلسة",
            "افتح تطبيق السائق وسجّل الدخول من جديد ليستمر تنبيهك بالطلبات الجديدة");
        prefs.edit().putBoolean(K_AUTHWARN, true).apply();
      }
      return true;
    }
    if (r.code != 200) return false;
    prefs.edit().putBoolean(K_AUTHWARN, false).apply();

    JSONArray arr = r.json().optJSONArray("requests");
    Set<String> pending = new HashSet<String>();
    Map<String, JSONObject> byId = new HashMap<String, JSONObject>();
    Map<String, String> mine = new HashMap<String, String>();
    String uid = prefs.getString(K_UID, "");
    if (arr != null) {
      for (int i = 0; i < arr.length(); i++) {
        JSONObject o = arr.optJSONObject(i);
        if (o == null) continue;
        String id = o.optString("id", "");
        String status = o.optString("status", "");
        byId.put(id, o);
        if ("pending".equals(status)) pending.add(id);
        if (!uid.isEmpty() && uid.equals(o.optString("transport_company_id", ""))) {
          mine.put(id, status);
        }
      }
    }

    // أول فحص بعد التفعيل يسجل الوضع الحالي بهدوء بدون إشعارات
    if (!prefs.getBoolean(K_SEEDED, false)) {
      saveState(prefs, pending, mine);
      return true;
    }

    Set<String> seen = prefs.getStringSet(K_SEEN, new HashSet<String>());
    ArrayList<String> fresh = new ArrayList<String>();
    for (String id : pending) {
      if (!seen.contains(id)) fresh.add(id);
    }
    if (fresh.size() == 1) {
      notifyUser(c, ID_NEW, "طلب جديد متاح 🆕", describe(byId.get(fresh.get(0))));
    } else if (fresh.size() > 1) {
      StringBuilder sb = new StringBuilder();
      for (String id : fresh) {
        if (sb.length() > 0) sb.append('\n');
        sb.append(describe(byId.get(id)));
      }
      notifyUser(c, ID_NEW, fresh.size() + " طلبات جديدة متاحة 🆕", sb.toString());
    }

    Map<String, String> prevMine = loadMine(prefs);
    for (Map.Entry<String, String> e : mine.entrySet()) {
      String was = prevMine.get(e.getKey());
      if (was != null && !"canceled".equals(was) && "canceled".equals(e.getValue())) {
        notifyUser(c, ID_CANCEL, "تم إلغاء شحنة ⚠️", describe(byId.get(e.getKey())));
      }
    }

    saveState(prefs, pending, mine);
    return true;
  }

  private static String describe(JSONObject o) {
    if (o == null) return "شحنة على المنصة";
    String hosp = o.optString("hospital_name", "مستشفى");
    String waste = o.optString("waste_type", "");
    String wasteLabel = MainActivity.WASTE.containsKey(waste) ? MainActivity.WASTE.get(waste) : waste;
    double qty = o.optDouble("quantity", 0);
    String qtyText = qty == Math.floor(qty)
        ? String.valueOf((long) qty)
        : String.format(java.util.Locale.US, "%.1f", qty);
    StringBuilder sb = new StringBuilder(hosp);
    if (!wasteLabel.isEmpty()) sb.append(" — ").append(wasteLabel);
    if (qty > 0) sb.append(" · ").append(qtyText).append(" كجم");
    return sb.toString();
  }

  private static void saveState(SharedPreferences prefs, Set<String> pending, Map<String, String> mine) {
    JSONObject mineJson = new JSONObject();
    try {
      for (Map.Entry<String, String> e : mine.entrySet()) mineJson.put(e.getKey(), e.getValue());
    } catch (Exception ignored) {}
    prefs.edit()
        .putStringSet(K_SEEN, new HashSet<String>(pending))
        .putString(K_MINE, mineJson.toString())
        .putBoolean(K_SEEDED, true)
        .apply();
  }

  private static Map<String, String> loadMine(SharedPreferences prefs) {
    Map<String, String> out = new HashMap<String, String>();
    try {
      JSONObject j = new JSONObject(prefs.getString(K_MINE, "{}"));
      java.util.Iterator<String> it = j.keys();
      while (it.hasNext()) {
        String k = it.next();
        out.put(k, j.optString(k, ""));
      }
    } catch (Exception ignored) {}
    return out;
  }

  static void notifyUser(Context c, int id, String title, String text) {
    try {
      if (Build.VERSION.SDK_INT >= 33
          && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
              != PackageManager.PERMISSION_GRANTED) {
        return;
      }
      NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;
      if (Build.VERSION.SDK_INT >= 26) {
        nm.createNotificationChannel(
            new NotificationChannel(CHANNEL, "طلبات جديدة", NotificationManager.IMPORTANCE_HIGH));
      }
      Intent open = new Intent(c, MainActivity.class);
      PendingIntent pi = PendingIntent.getActivity(
          c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      Notification.Builder b = Build.VERSION.SDK_INT >= 26
          ? new Notification.Builder(c, CHANNEL)
          : new Notification.Builder(c);
      b.setSmallIcon(R.drawable.icon)
          .setContentTitle(title)
          .setContentText(text)
          .setStyle(new Notification.BigTextStyle().bigText(text))
          .setAutoCancel(true)
          .setContentIntent(pi);
      nm.notify(id, b.build());
    } catch (Exception ignored) {}
  }
}
