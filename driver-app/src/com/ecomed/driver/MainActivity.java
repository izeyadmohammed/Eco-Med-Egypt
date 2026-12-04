package com.ecomed.driver;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.util.HashMap;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
  static final String P_PREFS = "ecomed";
  static final String K_COOKIE = "cookie";
  static final String K_NAME = "user_name";
  static final String K_REQ = "track_req";
  static final String K_STATE = "track_state";
  static final String K_MSG = "track_msg";
  static final String K_LAST = "track_last";
  static final String K_DIST = "track_dist";
  static final String K_NOSTART = "track_nostart";
  static final String ACTION_NEW_ORDER = "com.ecomed.driver.NEW_ORDER";

  static final HashMap<String, String> WASTE = new HashMap<String, String>();
  static final HashMap<String, String> WASTE_ICON = new HashMap<String, String>();
  static {
    WASTE.put("glass", "زجاج طبي"); WASTE_ICON.put("glass", "🧪");
    WASTE.put("pharmaceutical", "أدوية منتهية الصلاحية"); WASTE_ICON.put("pharmaceutical", "💊");
    WASTE.put("chemical", "مخلفات كيميائية"); WASTE_ICON.put("chemical", "⚗️");
    WASTE.put("supplies", "مستلزمات طبية"); WASTE_ICON.put("supplies", "🩺");
    WASTE.put("infectious", "مخلفات معدية"); WASTE_ICON.put("infectious", "☣️");
    WASTE.put("sharps", "أدوات حادة ملوثة"); WASTE_ICON.put("sharps", "💉");
    WASTE.put("general", "مخلفات عامة"); WASTE_ICON.put("general", "🗑️");
  }

  private SharedPreferences prefs;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private LinearLayout listBox;
  private LinearLayout statusCard;
  private TextView sectionTitle;
  private String pendingTrackReqId;
  private boolean sessionShown;
  private int tick;
  private String lastRenderedState = "";
  private boolean loadingList;
  private LinearLayout availSec;
  private LinearLayout availBox;
  private TextView availTitle;
  private Button refreshBtn;
  private BroadcastReceiver newOrderReceiver;

  private final Runnable refresher = new Runnable() {
    @Override public void run() {
      if (sessionShown) {
        updateStatus();
        tick++;
        if (tick % 30 == 0) loadShipments(true);
      }
      handler.postDelayed(this, 1000);
    }
  };

  @Override protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    Window w = getWindow();
    w.getDecorView().setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
    w.setStatusBarColor(Ui.HEADER_B);
    w.setNavigationBarColor(Ui.HEADER_B);
    prefs = getSharedPreferences(P_PREFS, MODE_PRIVATE);
    newOrderReceiver = new BroadcastReceiver() {
      @Override public void onReceive(Context c, Intent i) {
        if (sessionShown) {
          toast("وصل طلب جديد 🆕");
          loadShipments(true);
        }
      }
    };
    IntentFilter nf = new IntentFilter(ACTION_NEW_ORDER);
    if (Build.VERSION.SDK_INT >= 33) {
      registerReceiver(newOrderReceiver, nf, Context.RECEIVER_NOT_EXPORTED);
    } else {
      registerReceiver(newOrderReceiver, nf);
    }
    if (prefs.getString(K_COOKIE, null) != null) showSession(); else showLogin();
    handler.postDelayed(refresher, 1000);
  }

  @Override protected void onDestroy() {
    handler.removeCallbacks(refresher);
    try { unregisterReceiver(newOrderReceiver); } catch (Exception ignored) {}
    super.onDestroy();
  }

  private void setRoot(View v) {
    FrameLayout f = new FrameLayout(this);
    f.setBackgroundColor(Ui.BG);
    f.addView(v);
    setContentView(f);
  }

  // ---------------- Login ----------------

  private void showLogin() {
    sessionShown = false;
    LinearLayout root = Ui.col(this);

    FrameLayout header = new FrameLayout(this);
    header.setBackground(Ui.headerGrad(this, 30));
    LinearLayout hcol = Ui.col(this);
    hcol.setGravity(Gravity.CENTER);
    TextView logo = Ui.tv(this, "♻", 34, 0xFFFFFFFF, true);
    logo.setGravity(Gravity.CENTER);
    logo.setBackground(Ui.round(this, 0x33FFFFFF, 100));
    LinearLayout.LayoutParams lpLogo = Ui.lp(Ui.dp(this, 78), Ui.dp(this, 78));
    hcol.addView(logo, lpLogo);
    TextView brand = Ui.tv(this, "Eco Med", 27, 0xFFFFFFFF, true);
    LinearLayout.LayoutParams lpBrand = Ui.lpm(this, -2, -2, 0, 12, 0, 0);
    hcol.addView(brand, lpBrand);
    hcol.addView(Ui.tv(this, "EGYPT • تطبيق السائق", 13, 0xFFB6D5D6, false),
        Ui.lpm(this, -2, -2, 0, 2, 0, 0));
    hcol.addView(Ui.tv(this, "تتبع مباشر لشحنات المخلفات الطبية", 14, 0xFFD8ECEA, false),
        Ui.lpm(this, -2, -2, 0, 10, 0, 0));
    header.addView(hcol, new FrameLayout.LayoutParams(-1, -1));
    root.addView(header, Ui.lp(-1, Ui.dp(this, 300)));

    LinearLayout card = Ui.card(this);
    TextView title = Ui.tv(this, "تسجيل الدخول", 20, Ui.INK, true);
    card.addView(title);
    card.addView(Ui.tv(this, "سجّل الدخول بحساب شركة النقل للمتابعة", 13, Ui.MUTED, false),
        Ui.lpm(this, -1, -2, 0, 4, 0, 18));

    card.addView(Ui.label(this, "رقم الموبايل أو البريد الإلكتروني"), Ui.lpm(this, -1, -2, 0, 0, 0, 6));
    final EditText ident = Ui.input(this, "01XXXXXXXXX أو name@example.com");
    ident.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
    card.addView(ident, Ui.lpm(this, -1, -2, 0, 0, 0, 14));

    card.addView(Ui.label(this, "كلمة المرور"), Ui.lpm(this, -1, -2, 0, 0, 0, 6));
    final EditText pass = Ui.input(this, "••••••••");
    pass.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
    card.addView(pass, Ui.lpm(this, -1, -2, 0, 0, 0, 4));

    final TextView err = Ui.tv(this, "", 13, Ui.DANGER, false);
    err.setVisibility(View.GONE);
    card.addView(err, Ui.lpm(this, -1, -2, 0, 8, 0, 0));

    final Button login = Ui.btn(this, "دخول", true);
    card.addView(login, Ui.lpm(this, -1, Ui.dp(this, 52), 0, 16, 0, 0));

    LinearLayout.LayoutParams lpCard = Ui.lpm(this, -1, -2, 20, 0, 20, 0);
    lpCard.topMargin = -Ui.dp(this, 48);
    root.addView(card, lpCard);

    TextView foot = Ui.tv(this, "مخصص لشركات النقل المعتمدة في منصة Eco Med فقط", 12, Ui.MUTED, false);
    foot.setGravity(Gravity.CENTER);
    root.addView(foot, Ui.lpm(this, -1, -2, 24, 28, 24, 24));

    ScrollView sv = new ScrollView(this);
    sv.setFillViewport(true);
    sv.addView(root);
    setRoot(sv);

    login.setOnClickListener(new View.OnClickListener() {
      @Override public void onClick(View v) {
        final String id = ident.getText().toString().trim();
        final String pw = pass.getText().toString();
        if (id.isEmpty() || pw.isEmpty()) {
          err.setText("أكمل كل الحقول");
          err.setVisibility(View.VISIBLE);
          return;
        }
        err.setVisibility(View.GONE);
        login.setEnabled(false);
        login.setText("جاري تسجيل الدخول…");
        new Thread(new Runnable() {
          @Override public void run() {
            final Api.Result r = Api.login(id, pw);
            runOnUiThread(new Runnable() {
              @Override public void run() {
                login.setEnabled(true);
                login.setText("دخول");
                if (r.code == 200) {
                  JSONObject user = r.json().optJSONObject("user");
                  String role = user != null ? user.optString("role", "") : "";
                  if (!"transport".equals(role)) {
                    err.setText("هذا التطبيق مخصص لحسابات شركات النقل فقط");
                    err.setVisibility(View.VISIBLE);
                    return;
                  }
                  String name = user != null ? user.optString("name", "") : "";
                  SharedPreferences.Editor ed = prefs.edit();
                  if (r.cookie != null) ed.putString(K_COOKIE, r.cookie);
                  ed.putString(K_NAME, name);
                  ed.putString(OrderPollService.K_UID, user != null ? user.optString("id", "") : "");
                  ed.apply();
                  showSession();
                } else {
                  err.setText(r.code == -1 ? Api.errorFrom(r)
                      : "تعذر تسجيل الدخول: " + Api.errorFrom(r));
                  err.setVisibility(View.VISIBLE);
                }
              }
            });
          }
        }).start();
      }
    });
  }

  // ---------------- Session ----------------

  private void showSession() {
    sessionShown = true;
    tick = 0;
    lastRenderedState = "";

    LinearLayout header = Ui.col(this);
    header.setBackground(Ui.headerGrad(this, 26));
    int hp = Ui.dp(this, 20);
    header.setPadding(hp, Ui.dp(this, 26), hp, Ui.dp(this, 22));
    LinearLayout hrow = Ui.row(this);
    LinearLayout whoCol = Ui.col(this);
    String name = prefs.getString(K_NAME, "");
    whoCol.addView(Ui.tv(this, "أهلاً، " + (name.isEmpty() ? "بك" : name), 20, 0xFFFFFFFF, true));
    whoCol.addView(Ui.tv(this, "شركة نقل معتمدة", 12.5f, 0xFFB6D5D6, false),
        Ui.lpm(this, -2, -2, 0, 2, 0, 0));
    LinearLayout.LayoutParams lpWho = Ui.lp(0, -2);
    lpWho.weight = 1;
    hrow.addView(whoCol, lpWho);
    Button logout = new Button(this);
    logout.setText("خروج");
    logout.setTextSize(13);
    logout.setTypeface(Ui.bold(this));
    logout.setTextColor(0xFFFFFFFF);
    logout.setAllCaps(false);
    logout.setMinHeight(0);
    logout.setMinimumHeight(0);
    logout.setStateListAnimator(null);
    logout.setBackground(Ui.roundStroke(this, 0x22FFFFFF, 0x55FFFFFF, 1, 12));
    int lp = Ui.dp(this, 14), lpv = Ui.dp(this, 8);
    logout.setPadding(lp, lpv, lp, lpv);
    logout.setOnClickListener(new View.OnClickListener() {
      @Override public void onClick(View v) { doLogout(); }
    });
    hrow.addView(logout);
    header.addView(hrow);

    LinearLayout content = Ui.col(this);
    int cp = Ui.dp(this, 16);
    content.setPadding(cp, cp, cp, Ui.dp(this, 24));

    statusCard = Ui.card(this);
    content.addView(statusCard, Ui.lpm(this, -1, -2, 0, 0, 0, 16));

    LinearLayout notifCard = Ui.card(this);
    LinearLayout nrow = Ui.row(this);
    LinearLayout ntc = Ui.col(this);
    ntc.addView(Ui.tv(this, "🔔 إشعارات الطلبات الجديدة", 15.5f, Ui.INK, true));
    ntc.addView(Ui.tv(this,
        "تنبيه عند ظهور طلب جديد أو إلغاء شحنة مسندة إليك، حتى لو التطبيق مقفول (فحص كل 15 دقيقة تقريباً)",
        12, Ui.MUTED, false), Ui.lpm(this, -1, -2, 0, 3, 0, 0));
    LinearLayout.LayoutParams lpNtc = Ui.lp(0, -2);
    lpNtc.weight = 1;
    nrow.addView(ntc, lpNtc);
    final Switch notifSwitch = new Switch(this);
    notifSwitch.setChecked(prefs.getBoolean(OrderPollService.K_ENABLED, true));
    nrow.addView(notifSwitch);
    notifCard.addView(nrow);
    content.addView(notifCard, Ui.lpm(this, -1, -2, 0, 0, 0, 16));
    notifSwitch.setOnCheckedChangeListener(new android.widget.CompoundButton.OnCheckedChangeListener() {
      @Override public void onCheckedChanged(android.widget.CompoundButton b, boolean on) {
        prefs.edit().putBoolean(OrderPollService.K_ENABLED, on).apply();
        if (on) {
          OrderPollService.schedule(MainActivity.this);
          maybeAskNotifPermission();
          seedNotifState();
          toast("تم تفعيل إشعارات الطلبات الجديدة");
        } else {
          OrderPollService.cancel(MainActivity.this);
          toast("تم إيقاف إشعارات الطلبات الجديدة");
        }
      }
    });

    availSec = Ui.col(this);
    availTitle = Ui.tv(this, "طلبات جديدة متاحة", 16, Ui.INK, true);
    availSec.addView(availTitle, Ui.lpm(this, -1, -2, 2, 0, 2, 10));
    availBox = Ui.col(this);
    availSec.addView(availBox, Ui.lp(-1, -2));
    availSec.setVisibility(View.GONE);
    content.addView(availSec, Ui.lpm(this, -1, -2, 0, 0, 0, 16));

    LinearLayout secRow = Ui.row(this);
    sectionTitle = Ui.tv(this, "الشحنات قيد النقل", 16, Ui.INK, true);
    LinearLayout.LayoutParams lpTitle = Ui.lp(0, -2);
    lpTitle.weight = 1;
    secRow.addView(sectionTitle, lpTitle);
    refreshBtn = Ui.btnGhost(this, "تحديث القائمة");
    refreshBtn.setOnClickListener(new View.OnClickListener() {
      @Override public void onClick(View v) {
        refreshBtn.setEnabled(false);
        refreshBtn.setText("جاري التحديث…");
        loadShipments(false);
      }
    });
    secRow.addView(refreshBtn);
    content.addView(secRow, Ui.lpm(this, -1, -2, 2, 0, 2, 10));

    listBox = Ui.col(this);
    content.addView(listBox, Ui.lp(-1, -2));

    LinearLayout note = Ui.col(this);
    note.setBackground(Ui.round(this, Ui.AMBER_TINT, 14));
    int np = Ui.dp(this, 14);
    note.setPadding(np, np, np, np);
    note.addView(Ui.tv(this,
        "ملاحظة: أثناء الرحلة اترك الموبايل مشحوناً، ولو توقف التتبع عند قفل الشاشة عطّل «توفير البطارية» لهذا التطبيق من إعدادات الموبايل.",
        12, Ui.AMBER, false));
    content.addView(note, Ui.lpm(this, -1, -2, 0, 16, 0, 0));

    ScrollView sv = new ScrollView(this);
    sv.addView(content);
    LinearLayout outer = Ui.col(this);
    outer.addView(header, Ui.lp(-1, -2));
    outer.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
    setRoot(outer);

    updateStatus();
    loadShipments(false);
    ensureNotifSetup();
    Push.sync(this);
  }

  private void doLogout() {
    final String cookie = prefs.getString(K_COOKIE, null);
    final String fcmToken = prefs.getString(Push.K_TOKEN, null);
    OrderPollService.cancel(this);
    prefs.edit().clear().apply();
    stopTrackingService(false);
    if (cookie != null) {
      new Thread(new Runnable() {
        @Override public void run() {
          if (fcmToken != null) Api.fcmUnregister(cookie, fcmToken);
          Api.logout(cookie);
        }
      }).start();
    }
    showLogin();
  }

  // ---------------- New-order notifications ----------------

  private void maybeAskNotifPermission() {
    if (Build.VERSION.SDK_INT >= 33
        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 43);
    }
  }

  private void seedNotifState() {
    if (prefs.getBoolean(OrderPollService.K_SEEDED, false)) return;
    new Thread(new Runnable() {
      @Override public void run() { OrderPollService.poll(MainActivity.this); }
    }).start();
  }

  private void ensureNotifSetup() {
    if (!prefs.getBoolean(OrderPollService.K_ENABLED, true)) return;
    OrderPollService.schedule(this);
    maybeAskNotifPermission();
    seedNotifState();
  }

  // ---------------- Status card ----------------

  private String shortId(String id) {
    if (id == null) return "";
    return "EM-" + id.substring(0, Math.min(6, id.length())).toUpperCase();
  }

  private String fmtDist(long meters) {
    if (meters < 0) return null;
    if (meters >= 1000) {
      return String.format(java.util.Locale.US, "%.1f", meters / 1000.0) + " كم";
    }
    return meters + " م";
  }

  private void updateStatus() {
    if (statusCard == null) return;
    String state = prefs.getString(K_STATE, "idle");
    String msg = prefs.getString(K_MSG, "");
    String reqId = prefs.getString(K_REQ, "");
    String last = prefs.getString(K_LAST, "");
    long dist = prefs.getLong(K_DIST, -1);
    String renderKey = state + "|" + msg + "|" + reqId + "|" + last + "|" + dist;
    if (renderKey.equals(lastRenderedState)) return;
    lastRenderedState = renderKey;

    statusCard.removeAllViews();
    statusCard.setElevation(Ui.dp(this, 3));
    int p = Ui.dp(this, 18);
    statusCard.setPadding(p, p, p, p);

    if ("active".equals(state) || "preparing".equals(state)) {
      boolean active = "active".equals(state);
      statusCard.setBackground(Ui.roundStroke(this, active ? Ui.OK_TINT : Ui.CARD, active ? Ui.OK : Ui.LINE, 1.5f, 18));
      LinearLayout r1 = Ui.row(this);
      r1.addView(Ui.dot(this, active ? Ui.OK : Ui.AMBER, 10), Ui.lpm(this, -2, -2, 0, 0, 8, 0));
      r1.addView(Ui.tv(this, active ? "التتبع يعمل الآن" : "جاري تجهيز التتبع…", 15.5f,
          active ? Ui.OK : Ui.AMBER, true));
      statusCard.addView(r1);
      if (!reqId.isEmpty()) {
        statusCard.addView(infoRow("الشحنة", shortId(reqId)));
      }
      if (active) {
        statusCard.addView(infoRow("آخر إرسال", last.isEmpty() ? "بانتظار أول نقطة…" : last));
        String d = fmtDist(dist);
        if (d != null) statusCard.addView(infoRow("المسافة حتى المستشفى", d));
      } else {
        statusCard.addView(Ui.tv(this, "يتم تشغيل خدمة الموقع في الخلفية", 12.5f, Ui.MUTED, false),
            Ui.lpm(this, -1, -2, 0, 8, 0, 0));
      }
      Button stop = Ui.btnDanger(this, "⏹  إيقاف التتبع");
      stop.setOnClickListener(new View.OnClickListener() {
        @Override public void onClick(View v) { stopTrackingService(true); }
      });
      statusCard.addView(stop, Ui.lpm(this, -1, Ui.dp(this, 46), 0, 14, 0, 0));
    } else if ("arrived".equals(state)) {
      statusCard.setBackground(Ui.roundStroke(this, Ui.OK_TINT, Ui.OK, 1.5f, 18));
      LinearLayout r1 = Ui.row(this);
      r1.addView(Ui.tv(this, "✔", 16, Ui.OK, true), Ui.lpm(this, -2, -2, 0, 0, 8, 0));
      r1.addView(Ui.tv(this, "وصلت الشحنة", 15.5f, Ui.OK, true));
      statusCard.addView(r1);
      statusCard.addView(Ui.tv(this,
          msg.isEmpty() ? "تم تسجيل الوصول عند المستشفى وإيقاف التتبع تلقائياً" : msg,
          12.5f, Ui.MUTED, false), Ui.lpm(this, -1, -2, 0, 6, 0, 0));
      Button ok = Ui.btn(this, "حسناً", true);
      ok.setOnClickListener(new View.OnClickListener() {
        @Override public void onClick(View v) {
          prefs.edit().putString(K_STATE, "idle").remove(K_REQ).apply();
          lastRenderedState = "";
          updateStatus();
          loadShipments(true);
        }
      });
      statusCard.addView(ok, Ui.lpm(this, -1, Ui.dp(this, 46), 0, 14, 0, 0));
    } else if ("error".equals(state)) {
      statusCard.setBackground(Ui.roundStroke(this, Ui.DANGER_TINT, Ui.DANGER, 1.5f, 18));
      LinearLayout r1 = Ui.row(this);
      r1.addView(Ui.dot(this, Ui.DANGER, 10), Ui.lpm(this, -2, -2, 0, 0, 8, 0));
      r1.addView(Ui.tv(this, "توقف التتبع", 15.5f, Ui.DANGER, true));
      statusCard.addView(r1);
      statusCard.addView(Ui.tv(this, msg.isEmpty() ? "حدث خطأ غير متوقع" : msg, 12.5f, Ui.MUTED, false),
          Ui.lpm(this, -1, -2, 0, 6, 0, 0));
      Button ok = Ui.btn(this, "حسناً", true);
      ok.setOnClickListener(new View.OnClickListener() {
        @Override public void onClick(View v) {
          prefs.edit().putString(K_STATE, "idle").remove(K_REQ).apply();
          lastRenderedState = "";
          updateStatus();
          loadShipments(true);
        }
      });
      statusCard.addView(ok, Ui.lpm(this, -1, Ui.dp(this, 46), 0, 14, 0, 0));
    } else {
      statusCard.setBackground(Ui.round(this, Ui.CARD, 18));
      LinearLayout r1 = Ui.row(this);
      r1.addView(Ui.dot(this, Ui.GRAY_DOT, 10), Ui.lpm(this, -2, -2, 0, 0, 8, 0));
      r1.addView(Ui.tv(this, "التتبع متوقف", 15.5f, Ui.INK, true));
      statusCard.addView(r1);
      statusCard.addView(Ui.tv(this, "التتبع يبدأ تلقائياً فور قبول أي طلب",
          12.5f, Ui.MUTED, false), Ui.lpm(this, -1, -2, 0, 6, 0, 0));
    }
  }

  private View infoRow(String k, String v) {
    LinearLayout r = Ui.row(this);
    r.addView(Ui.tv(this, k, 13, Ui.MUTED, false));
    TextView val = Ui.tv(this, v, 13.5f, Ui.INK, true);
    LinearLayout.LayoutParams lp = Ui.lpm(this, 0, -2, 8, 0, 0, 0);
    lp.weight = 1;
    r.addView(val, lp);
    LinearLayout wrap = Ui.col(this);
    wrap.addView(r, Ui.lpm(this, -1, -2, 0, 8, 0, 0));
    return wrap;
  }

  // Auto-start tracking on the first transit shipment when idle (covers orders
  // accepted from the website too). A shipment the driver stopped by hand is
  // skipped until it leaves the transit list.
  private void maybeAutoStart(String transitId) {
    if (transitId == null || transitId.isEmpty()) return;
    if (!"idle".equals(prefs.getString(K_STATE, "idle"))) return;
    // A leftover tracked id with state idle is stale (service already stopped).
    if (!prefs.getString(K_REQ, "").isEmpty()) prefs.edit().remove(K_REQ).apply();
    if (transitId.equals(prefs.getString(K_NOSTART, ""))) return;
    startTracking(transitId);
  }

  private void changeStatus(final String id, final String status, final Button btn,
      final String busyText, final String doneText) {
    final String cookie = prefs.getString(K_COOKIE, null);
    if (cookie == null) return;
    btn.setEnabled(false);
    btn.setText(busyText);
    new Thread(new Runnable() {
      @Override public void run() {
        final Api.Result r = Api.setStatus(cookie, id, status);
        runOnUiThread(new Runnable() {
          @Override public void run() {
            if (r.code == 200) {
              if ("arrived".equals(status)) markArrived(id);
              toast(doneText);
              loadShipments(true);
              return;
            }
            btn.setEnabled(true);
            btn.setText(busyText.contains("الوصول") ? "تأكيد الوصول للمنشأة" : "إتمام التسليم");
            toast(r.code == -1 ? Api.errorFrom(r) : "تعذر تغيير الحالة: " + Api.errorFrom(r));
            if (r.code == 400) loadShipments(true);
          }
        });
      }
    }).start();
  }

  private void markArrived(String reqId) {
    if (!reqId.equals(prefs.getString(K_REQ, ""))) return;
    Intent svc = new Intent(this, TrackingService.class);
    svc.setAction(TrackingService.ACTION_ARRIVED);
    try { startService(svc); } catch (Exception ignored) {}
  }

  // ---------------- Shipments list ----------------

  private void restoreRefreshBtn() {
    if (refreshBtn != null) {
      refreshBtn.setEnabled(true);
      refreshBtn.setText("تحديث القائمة");
    }
  }

  private void loadShipments(final boolean silent) {
    final String cookie = prefs.getString(K_COOKIE, null);
    if (cookie == null) {
      restoreRefreshBtn();
      return;
    }
    if (loadingList) {
      if (!silent) toast("جاري التحديث…");
      return;
    }
    loadingList = true;
    new Thread(new Runnable() {
      @Override public void run() {
        final Api.Result r = Api.requests(cookie);
        runOnUiThread(new Runnable() {
          @Override public void run() {
            loadingList = false;
            restoreRefreshBtn();
            if (r.code == 401 || r.code == 403) {
              prefs.edit().remove(K_COOKIE).apply();
              toast("انتهت الجلسة — سجّل الدخول من جديد");
              showLogin();
              return;
            }
            if (r.code != 200) {
              if (!silent) toast("تعذر تحميل الشحنات (كود " + r.code + ")");
              return;
            }
            fillList(r.json().optJSONArray("requests"));
            if (!silent) toast("تم تحديث القائمة");
          }
        });
      }
    }).start();
  }

  private void fillList(JSONArray arr) {
    listBox.removeAllViews();
    if (availBox != null) availBox.removeAllViews();
    final String trackingId = prefs.getString(K_REQ, "");
    final String state = prefs.getString(K_STATE, "idle");
    int count = 0;
    int avail = 0;
    String firstTransitId = null;
    boolean noStartStillTransit = false;
    final String noStartId = prefs.getString(K_NOSTART, "");
    if (arr != null) {
      for (int i = 0; i < arr.length(); i++) {
        JSONObject o = arr.optJSONObject(i);
        if (o == null) continue;
        String st = o.optString("status", "");
        if ("pending".equals(st)) {
          avail++;
          if (availBox != null) {
            availBox.addView(pendingCard(o), Ui.lpm(this, -1, -2, 0, 0, 0, 12));
          }
          continue;
        }
        if (!"transit".equals(st) && !"arrived".equals(st)) continue;
        count++;
        if ("transit".equals(st)) {
          if (firstTransitId == null) firstTransitId = o.optString("id", "");
          if (o.optString("id", "").equals(noStartId)) noStartStillTransit = true;
        }
        listBox.addView(shipmentCard(o, trackingId, state),
            Ui.lpm(this, -1, -2, 0, 0, 0, 12));
      }
    }
    if (!noStartId.isEmpty() && !noStartStillTransit) {
      prefs.edit().remove(K_NOSTART).apply();
    }
    if (availSec != null) {
      availSec.setVisibility(avail > 0 ? View.VISIBLE : View.GONE);
      availTitle.setText("طلبات جديدة متاحة (" + avail + ")");
    }
    sectionTitle.setText("شحناتي الحالية (" + count + ")");
    maybeAutoStart(firstTransitId);
    if (count == 0) {
      LinearLayout empty = Ui.col(this);
      empty.setGravity(Gravity.CENTER);
      empty.setBackground(Ui.roundStroke(this, Ui.CARD, Ui.LINE, 1, 18));
      int ep = Ui.dp(this, 26);
      empty.setPadding(ep, ep, ep, ep);
      TextView ic = Ui.tv(this, "🚛", 34, Ui.MUTED, false);
      ic.setGravity(Gravity.CENTER);
      empty.addView(ic);
      TextView t1 = Ui.tv(this, "لا توجد شحنات حالية حالياً", 14.5f, Ui.INK, true);
      t1.setGravity(Gravity.CENTER);
      empty.addView(t1, Ui.lpm(this, -1, -2, 0, 8, 0, 0));
      TextView t2 = Ui.tv(this, "اقبل طلباً جديداً من قائمة «طلبات جديدة متاحة» أعلاه أو من الموقع، وسيبدأ التتبع تلقائياً",
          12.5f, Ui.MUTED, false);
      t2.setGravity(Gravity.CENTER);
      empty.addView(t2, Ui.lpm(this, -1, -2, 0, 4, 0, 0));
      listBox.addView(empty);
    }
  }

  private View pendingCard(final JSONObject req) {
    final String id = req.optString("id", "");

    LinearLayout card = Ui.col(this);
    card.setBackground(Ui.roundStroke(this, Ui.CARD, Ui.ACCENT, 1.5f, 18));
    card.setElevation(Ui.dp(this, 3));
    int p = Ui.dp(this, 16);
    card.setPadding(p, p, p, p);

    LinearLayout top = Ui.row(this);
    String hosp = req.optString("hospital_name", "مستشفى");
    TextView name = Ui.tv(this, hosp, 15.5f, Ui.INK, true);
    LinearLayout.LayoutParams lpName = Ui.lp(0, -2);
    lpName.weight = 1;
    top.addView(name, lpName);
    top.addView(Ui.chip(this, "متاح", 0xFFFFFFFF, Ui.ACCENT));
    card.addView(top);

    String waste = req.optString("waste_type", "");
    String wasteLabel = WASTE.containsKey(waste) ? WASTE.get(waste) : waste;
    String icon = WASTE_ICON.containsKey(waste) ? WASTE_ICON.get(waste) : "♻️";
    double qty = req.optDouble("quantity", 0);
    card.addView(Ui.tv(this, icon + "  " + wasteLabel + " — " + trimNum(qty) + " كجم",
        13, Ui.MUTED, false), Ui.lpm(this, -1, -2, 0, 8, 0, 0));

    LinearLayout bottom = Ui.row(this);
    bottom.addView(Ui.chip(this, shortId(id), Ui.MUTED, 0xFFEDF3F2));
    View spacer = new View(this);
    LinearLayout.LayoutParams lpSp = Ui.lp(0, 1);
    lpSp.weight = 1;
    bottom.addView(spacer, lpSp);
    final Button act = Ui.btn(this, "قبول الطلب", true);
    act.setTextSize(13.5f);
    int bpv = Ui.dp(this, 9), bph = Ui.dp(this, 14);
    act.setPadding(bph, bpv, bph, bpv);
    act.setOnClickListener(new View.OnClickListener() {
      @Override public void onClick(View v) { acceptOrder(id, act); }
    });
    bottom.addView(act);
    card.addView(bottom, Ui.lpm(this, -1, -2, 0, 12, 0, 0));
    return card;
  }

  private void acceptOrder(final String id, final Button btn) {
    final String cookie = prefs.getString(K_COOKIE, null);
    if (cookie == null) return;
    btn.setEnabled(false);
    btn.setText("جاري القبول…");
    new Thread(new Runnable() {
      @Override public void run() {
        final Api.Result r = Api.setStatus(cookie, id, "transit");
        runOnUiThread(new Runnable() {
          @Override public void run() {
            if (r.code == 200) {
              prefs.edit().remove(K_NOSTART).apply();
              toast("تم قبول الطلب — بدأ التتبع تلقائياً");
              loadShipments(true);
              startTracking(id);
              return;
            }
            btn.setEnabled(true);
            btn.setText("قبول الطلب");
            toast(r.code == -1 ? Api.errorFrom(r) : "تعذر قبول الطلب: " + Api.errorFrom(r));
            if (r.code == 400) loadShipments(true);
          }
        });
      }
    }).start();
  }

  private View shipmentCard(final JSONObject req, String trackingId, String state) {
    final String id = req.optString("id", "");
    final String st = req.optString("status", "");
    final boolean arrived = "arrived".equals(st);
    final boolean isTracking = !arrived && !trackingId.isEmpty() && trackingId.equals(id)
        && ("active".equals(state) || "preparing".equals(state));

    LinearLayout card = Ui.col(this);
    card.setBackground(isTracking
        ? Ui.roundStroke(this, Ui.CARD, Ui.OK, 1.5f, 18)
        : Ui.round(this, Ui.CARD, 18));
    card.setElevation(Ui.dp(this, 3));
    int p = Ui.dp(this, 16);
    card.setPadding(p, p, p, p);

    LinearLayout top = Ui.row(this);
    String hosp = req.optString("hospital_name", "مستشفى");
    TextView name = Ui.tv(this, hosp, 15.5f, Ui.INK, true);
    LinearLayout.LayoutParams lpName = Ui.lp(0, -2);
    lpName.weight = 1;
    top.addView(name, lpName);
    top.addView(Ui.chip(this,
        arrived ? "وصلت" : (isTracking ? "جارٍ التتبع" : "قيد النقل"),
        arrived || isTracking ? 0xFFFFFFFF : Ui.OK,
        arrived ? Ui.ACCENT : (isTracking ? Ui.OK : Ui.OK_TINT)));
    card.addView(top);

    String waste = req.optString("waste_type", "");
    String wasteLabel = WASTE.containsKey(waste) ? WASTE.get(waste) : waste;
    String icon = WASTE_ICON.containsKey(waste) ? WASTE_ICON.get(waste) : "♻️";
    double qty = req.optDouble("quantity", 0);
    card.addView(Ui.tv(this, icon + "  " + wasteLabel + " — " + trimNum(qty) + " كجم",
        13, Ui.MUTED, false), Ui.lpm(this, -1, -2, 0, 8, 0, 0));

    LinearLayout bottom = Ui.row(this);
    bottom.addView(Ui.chip(this, shortId(id), Ui.MUTED, 0xFFEDF3F2));
    View spacer = new View(this);
    LinearLayout.LayoutParams lpSp = Ui.lp(0, 1);
    lpSp.weight = 1;
    bottom.addView(spacer, lpSp);
    if (!arrived) {
      Button act;
      if (isTracking) {
        act = Ui.btnDanger(this, "إيقاف التتبع");
        act.setOnClickListener(new View.OnClickListener() {
          @Override public void onClick(View v) { stopTrackingService(true); }
        });
      } else {
        act = Ui.btn(this, "بدء التتبع المباشر", true);
        act.setTextSize(13.5f);
        act.setOnClickListener(new View.OnClickListener() {
          @Override public void onClick(View v) {
            prefs.edit().remove(K_NOSTART).apply();
            startTracking(id);
          }
        });
      }
      int bpv = Ui.dp(this, 9), bph = Ui.dp(this, 14);
      act.setPadding(bph, bpv, bph, bpv);
      bottom.addView(act);
    }
    card.addView(bottom, Ui.lpm(this, -1, -2, 0, 12, 0, 0));

    if (arrived) {
      final Button close = Ui.btn(this, "✅ إتمام التسليم", true);
      close.setOnClickListener(new View.OnClickListener() {
        @Override public void onClick(View v) {
          changeStatus(id, "closed", close, "جاري إتمام التسليم…", "تم إتمام التسليم");
        }
      });
      card.addView(close, Ui.lpm(this, -1, Ui.dp(this, 44), 0, 4, 0, 0));
    } else {
      final Button arr = Ui.btnGhost(this, "🏭 تأكيد الوصول للمنشأة");
      arr.setOnClickListener(new View.OnClickListener() {
        @Override public void onClick(View v) {
          changeStatus(id, "arrived", arr, "جاري تسجيل الوصول…", "تم تسجيل الوصول — توقف التتبع");
        }
      });
      card.addView(arr, Ui.lpm(this, -1, Ui.dp(this, 44), 0, 4, 0, 0));
    }
    return card;
  }

  private String trimNum(double d) {
    if (d == Math.floor(d)) return String.valueOf((long) d);
    return String.format(java.util.Locale.US, "%.1f", d);
  }

  // ---------------- Tracking control ----------------

  private void startTracking(String reqId) {
    if (reqId.equals(pendingTrackReqId)) return;
    if (Build.VERSION.SDK_INT >= 23
        && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
            != PackageManager.PERMISSION_GRANTED) {
      pendingTrackReqId = reqId;
      requestPermissions(new String[] {
          Manifest.permission.ACCESS_FINE_LOCATION,
          Manifest.permission.ACCESS_COARSE_LOCATION }, 41);
      return;
    }
    if (Build.VERSION.SDK_INT >= 33
        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
      pendingTrackReqId = reqId;
      requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 42);
      return;
    }
    launchService(reqId);
  }

  @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    if (requestCode == 41) {
      boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
      if (granted && pendingTrackReqId != null) {
        String id = pendingTrackReqId;
        pendingTrackReqId = null;
        startTracking(id);
      } else {
        pendingTrackReqId = null;
        toast("إذن الموقع مطلوب لتشغيل التتبع");
      }
    } else if (requestCode == 42) {
      if (pendingTrackReqId != null) {
        String id = pendingTrackReqId;
        pendingTrackReqId = null;
        launchService(id);
      }
    }
  }

  private void launchService(String reqId) {
    prefs.edit()
        .putString(K_REQ, reqId)
        .putString(K_STATE, "preparing")
        .remove(K_MSG).remove(K_LAST)
        .putLong(K_DIST, -1)
        .apply();
    Intent svc = new Intent(this, TrackingService.class);
    if (Build.VERSION.SDK_INT >= 26) startForegroundService(svc); else startService(svc);
    lastRenderedState = "";
    updateStatus();
    if (listBox != null) loadShipments(true);
    toast("بدأ التتبع المباشر للشحنة " + shortId(reqId));
  }

  private void stopTrackingService(boolean toastIt) {
    String cur = prefs.getString(K_REQ, "");
    Intent svc = new Intent(this, TrackingService.class);
    svc.setAction(TrackingService.ACTION_STOP);
    try { startService(svc); } catch (Exception ignored) {}
    SharedPreferences.Editor ed = prefs.edit().putString(K_STATE, "idle").remove(K_REQ).remove(K_MSG);
    if (toastIt && !cur.isEmpty()) ed.putString(K_NOSTART, cur);
    ed.apply();
    lastRenderedState = "";
    updateStatus();
    if (listBox != null) loadShipments(true);
    if (toastIt) toast("توقف التتبع");
  }

  private void toast(String s) {
    Toast.makeText(this, s, Toast.LENGTH_LONG).show();
  }
}
