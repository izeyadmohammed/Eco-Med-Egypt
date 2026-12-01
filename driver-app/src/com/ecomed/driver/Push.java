package com.ecomed.driver;

import android.content.Context;
import android.content.SharedPreferences;
import com.google.android.gms.tasks.OnCompleteListener;
import com.google.android.gms.tasks.Task;
import com.google.firebase.messaging.FirebaseMessaging;

// FCM token handling: fetch the device token and register it with the server for the logged-in driver.
final class Push {
  static final String K_TOKEN = "fcm_token";

  private Push() {}

  /** Fetch the current token and register it (call after login and on app start). */
  static void sync(final Context c) {
    try {
      FirebaseMessaging.getInstance().getToken().addOnCompleteListener(new OnCompleteListener<String>() {
        @Override public void onComplete(Task<String> t) {
          if (t.isSuccessful() && t.getResult() != null) register(c, t.getResult());
        }
      });
    } catch (Exception ignored) {}
  }

  static void register(final Context c, final String token) {
    final SharedPreferences prefs = c.getSharedPreferences(MainActivity.P_PREFS, Context.MODE_PRIVATE);
    prefs.edit().putString(K_TOKEN, token).apply();
    final String cookie = prefs.getString(MainActivity.K_COOKIE, null);
    if (cookie == null || cookie.isEmpty()) return;
    new Thread(new Runnable() {
      @Override public void run() { Api.fcmRegister(cookie, token); }
    }).start();
  }
}
