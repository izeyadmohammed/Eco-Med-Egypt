package com.ecomed.driver;

import android.content.Intent;
import android.content.SharedPreferences;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

// Receives instant pushes from the server (data-only messages), also while the app is closed.
public class EcoMedFcmService extends FirebaseMessagingService {
  @Override public void onNewToken(String token) {
    Push.register(this, token);
  }

  @Override public void onMessageReceived(RemoteMessage m) {
    Map<String, String> d = m.getData();
    if (d == null || !"new_order".equals(d.get("type"))) return;
    SharedPreferences prefs = getSharedPreferences(MainActivity.P_PREFS, MODE_PRIVATE);
    if (prefs.getString(MainActivity.K_COOKIE, null) == null) return; // logged out
    if (!prefs.getBoolean(OrderPollService.K_ENABLED, true)) return;
    String hosp = d.get("hospital_name");
    if (hosp == null || hosp.isEmpty()) hosp = "مستشفى";
    String waste = d.get("waste_type");
    if (waste == null) waste = "";
    String label = MainActivity.WASTE.containsKey(waste) ? MainActivity.WASTE.get(waste) : waste;
    double qty = 0;
    try { qty = Double.parseDouble(d.get("quantity")); } catch (Exception ignored) {}
    String qtyText = qty == Math.floor(qty)
        ? String.valueOf((long) qty)
        : String.format(java.util.Locale.US, "%.1f", qty);
    StringBuilder sb = new StringBuilder(hosp);
    if (!label.isEmpty()) sb.append(" — ").append(label);
    if (qty > 0) sb.append(" · ").append(qtyText).append(" كجم");
    OrderPollService.notifyUser(this, OrderPollService.ID_NEW, "طلب جديد متاح 🆕", sb.toString());
    // Wake the open list so it refreshes instantly (no export: same-package only).
    Intent i = new Intent(MainActivity.ACTION_NEW_ORDER);
    i.setPackage(getPackageName());
    sendBroadcast(i);
  }
}
