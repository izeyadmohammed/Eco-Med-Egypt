package com.ecomed.driver;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

public final class Api {
  public static final String DEFAULT_SERVER = "https://eco-med.hostless.app";

  private Api() {}

  public static final class Result {
    public int code;
    public String body = "";
    public String cookie;

    public JSONObject json() {
      try {
        return new JSONObject(body == null || body.isEmpty() ? "{}" : body);
      } catch (Exception e) {
        return new JSONObject();
      }
    }
  }

  public static String errorFrom(Result r) {
    try {
      String err = r.json().optString("error", "");
      if (!err.isEmpty()) return err;
    } catch (Exception ignored) {}
    if (r.code == -1) return "لا يوجد اتصال بالإنترنت";
    return "خطأ في الاتصال: " + r.code;
  }

  private static String readAll(InputStream in) throws Exception {
    if (in == null) return "";
    ByteArrayOutputStream bos = new ByteArrayOutputStream();
    byte[] buf = new byte[8192];
    int n;
    while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
    in.close();
    return new String(bos.toByteArray(), "UTF-8");
  }

  private static Result req(String method, String urlStr, String cookie, JSONObject payload) {
    Result r = new Result();
    HttpURLConnection c = null;
    try {
      c = (HttpURLConnection) new URL(urlStr).openConnection();
      c.setRequestMethod(method);
      c.setConnectTimeout(15000);
      c.setReadTimeout(20000);
      c.setRequestProperty("Accept", "application/json");
      // الخادم يرفض طلبات POST بدون هذا الترويسة (حماية CSRF)
      c.setRequestProperty("X-Requested-With", "EcoMed");
      if (cookie != null) c.setRequestProperty("Cookie", cookie);
      if (payload != null) {
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        OutputStream os = c.getOutputStream();
        os.write(payload.toString().getBytes("UTF-8"));
        os.close();
      }
      r.code = c.getResponseCode();
      String setCookie = c.getHeaderField("Set-Cookie");
      if (setCookie != null && setCookie.contains("ecomed_session=")) {
        r.cookie = setCookie.split(";", 2)[0];
      }
      InputStream in = r.code >= 400 ? c.getErrorStream() : c.getInputStream();
      r.body = readAll(in);
    } catch (Exception e) {
      r.code = -1;
      r.body = "{\"error\":" + JSONObject.quote("خطأ في الاتصال بالخادم") + "}";
    } finally {
      if (c != null) c.disconnect();
    }
    return r;
  }

  public static Result login(String ident, String pass) {
    JSONObject o = new JSONObject();
    try {
      o.put("identifier", ident);
      o.put("password", pass);
    } catch (Exception ignored) {}
    return req("POST", DEFAULT_SERVER + "/api/auth/login", null, o);
  }

  public static Result logout(String cookie) {
    return req("POST", DEFAULT_SERVER + "/api/auth/logout", cookie, new JSONObject());
  }

  public static Result fcmRegister(String cookie, String token) {
    JSONObject o = new JSONObject();
    try { o.put("token", token); } catch (Exception ignored) {}
    return req("POST", DEFAULT_SERVER + "/api/driver/fcm-token", cookie, o);
  }

  public static Result fcmUnregister(String cookie, String token) {
    JSONObject o = new JSONObject();
    try { o.put("token", token); } catch (Exception ignored) {}
    return req("POST", DEFAULT_SERVER + "/api/driver/fcm-token/remove", cookie, o);
  }

  public static Result setStatus(String cookie, String reqId, String status) {
    JSONObject o = new JSONObject();
    try { o.put("status", status); } catch (Exception ignored) {}
    return req("PATCH", DEFAULT_SERVER + "/api/requests/" + reqId + "/status", cookie, o);
  }

  public static Result requests(String cookie) {
    return req("GET", DEFAULT_SERVER + "/api/requests", cookie, null);
  }

  public static Result postPoint(String cookie, String reqId, double lat, double lon,
      Float speed, Float heading, Float accuracy) {
    JSONObject o = new JSONObject();
    try {
      o.put("lat", lat);
      o.put("lon", lon);
      if (speed != null) o.put("speed", speed.doubleValue());
      if (heading != null) o.put("heading", heading.doubleValue());
      if (accuracy != null) o.put("accuracy", accuracy.doubleValue());
    } catch (Exception ignored) {}
    return req("POST", DEFAULT_SERVER + "/api/tracking/" + reqId, cookie, o);
  }
}
