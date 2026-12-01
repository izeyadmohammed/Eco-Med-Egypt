package com.ecomed.hospital;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/** Eco Med hospital app: a WebView shell around the Eco Med site with a long-lived session. */
public class MainActivity extends Activity {
  static final String HOST = "eco-med.hostless.app";
  static final String START = "https://" + HOST + "/index.html";
  static final String COOKIE_NAME = "ecomed_session";
  static final int REQ_FILE = 11, REQ_LOC = 12;

  private WebView web;
  private ProgressBar bar;
  private LinearLayout offline;
  private SharedPreferences prefs;
  private ValueCallback<Uri[]> fileCb;
  private GeolocationPermissions.Callback geoCb;
  private String geoOrigin;
  private boolean failed;

  @Override
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    prefs = getSharedPreferences("ecomed", MODE_PRIVATE);
    if (Build.VERSION.SDK_INT >= 21) {
      getWindow().setStatusBarColor(Color.parseColor("#0f766e"));
    }

    FrameLayout root = new FrameLayout(this);
    web = new WebView(this);
    root.addView(web, new FrameLayout.LayoutParams(-1, -1));

    bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
    bar.setMax(100);
    root.addView(bar, new FrameLayout.LayoutParams(-1, 8, Gravity.TOP));

    offline = new LinearLayout(this);
    offline.setOrientation(LinearLayout.VERTICAL);
    offline.setGravity(Gravity.CENTER);
    offline.setBackgroundColor(Color.WHITE);
    offline.setPadding(60, 60, 60, 60);
    TextView t = new TextView(this);
    t.setText("لا يوجد اتصال بالإنترنت");
    t.setTextSize(20);
    t.setTextColor(Color.parseColor("#0f172a"));
    t.setGravity(Gravity.CENTER);
    TextView s = new TextView(this);
    s.setText("تأكد من الشبكة ثم أعد المحاولة. الطلبات اللي سجلتها بدون إنترنت بتتبعت تلقائياً لما الاتصال يرجع.");
    s.setTextSize(14);
    s.setTextColor(Color.parseColor("#475569"));
    s.setGravity(Gravity.CENTER);
    s.setPadding(0, 24, 0, 40);
    Button retry = new Button(this);
    retry.setText("إعادة المحاولة");
    retry.setOnClickListener(v -> { failed = false; offline.setVisibility(View.GONE); web.loadUrl(START); });
    offline.addView(t);
    offline.addView(s);
    offline.addView(retry);
    offline.setVisibility(View.GONE);
    root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
    setContentView(root);

    setupWeb();
    restoreSession();
    if (b != null) web.restoreState(b); else web.loadUrl(START);
  }

  private void setupWeb() {
    WebSettings ws = web.getSettings();
    ws.setJavaScriptEnabled(true);
    ws.setDomStorageEnabled(true);
    ws.setDatabaseEnabled(true);
    ws.setGeolocationEnabled(true);
    ws.setMediaPlaybackRequiresUserGesture(true);
    ws.setAllowFileAccess(false);
    ws.setAllowContentAccess(false);
    ws.setCacheMode(WebSettings.LOAD_DEFAULT);
    // The server gives app sessions a long (90 day) lifetime when it sees this marker.
    ws.setUserAgentString(ws.getUserAgentString() + " EcoMedHospitalApp/1.0");
    CookieManager cm = CookieManager.getInstance();
    cm.setAcceptCookie(true);
    if (Build.VERSION.SDK_INT >= 21) cm.setAcceptThirdPartyCookies(web, false);

    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if (HOST.equals(u.getHost())) return false;
        String sc = u.getScheme();
        if ("http".equals(sc) || "https".equals(sc) || "tel".equals(sc) || "mailto".equals(sc) || "geo".equals(sc)) {
          try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
        }
        return true;
      }
      @Override public void onPageStarted(WebView v, String url, Bitmap f) { failed = false; }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (r.isForMainFrame()) { failed = true; offline.setVisibility(View.VISIBLE); }
      }
      @Override public void onPageFinished(WebView v, String url) {
        if (!failed) offline.setVisibility(View.GONE);
        saveSession();
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public void onProgressChanged(WebView v, int p) {
        bar.setProgress(p);
        bar.setVisibility(p >= 100 ? View.GONE : View.VISIBLE);
      }
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (fileCb != null) fileCb.onReceiveValue(null);
        fileCb = cb;
        try {
          startActivityForResult(p.createIntent(), REQ_FILE);
        } catch (Exception e) {
          fileCb = null;
          return false;
        }
        return true;
      }
      @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
          geoCb = cb; geoOrigin = origin;
          requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC);
        } else cb.invoke(origin, true, false);
      }
    });
  }

  /** Keep a copy of the session cookie so the login survives even if the WebView drops its cookie jar. */
  private void saveSession() {
    CookieManager cm = CookieManager.getInstance();
    String c = cm.getCookie("https://" + HOST);
    if (c != null && c.contains(COOKIE_NAME + "=")) {
      for (String part : c.split(";")) {
        part = part.trim();
        if (part.startsWith(COOKIE_NAME + "=")) {
          prefs.edit().putString("session", part.substring(COOKIE_NAME.length() + 1)).apply();
          break;
        }
      }
    }
    cm.flush();
  }

  private void restoreSession() {
    CookieManager cm = CookieManager.getInstance();
    String c = cm.getCookie("https://" + HOST);
    if (c != null && c.contains(COOKIE_NAME + "=")) return;
    String saved = prefs.getString("session", null);
    if (saved != null) {
      cm.setCookie("https://" + HOST, COOKIE_NAME + "=" + saved + "; Max-Age=7776000; Path=/; Secure; HttpOnly");
      cm.flush();
    }
  }

  @Override protected void onActivityResult(int req, int res, Intent data) {
    if (req == REQ_FILE && fileCb != null) {
      Uri[] r = null;
      if (res == RESULT_OK && data != null) {
        if (data.getClipData() != null) {
          int n = data.getClipData().getItemCount();
          r = new Uri[n];
          for (int i = 0; i < n; i++) r[i] = data.getClipData().getItemAt(i).getUri();
        } else if (data.getData() != null) r = new Uri[] {data.getData()};
      }
      fileCb.onReceiveValue(r);
      fileCb = null;
    }
  }

  @Override public void onRequestPermissionsResult(int req, String[] p, int[] g) {
    if (req == REQ_LOC && geoCb != null) {
      boolean ok = g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED;
      geoCb.invoke(geoOrigin, ok, false);
      geoCb = null;
    }
  }

  @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
  @Override protected void onPause() { super.onPause(); saveSession(); }
  @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
}
