package com.ecomed.driver;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class Ui {
  public static final int ACCENT = 0xFF0B7A6B;
  public static final int ACCENT2 = 0xFF158075;
  public static final int HEADER_A = 0xFF0E5A4F;
  public static final int HEADER_B = 0xFF083038;
  public static final int BG = 0xFFEEF5F4;
  public static final int CARD = 0xFFFFFFFF;
  public static final int INK = 0xFF0F292C;
  public static final int MUTED = 0xFF56767B;
  public static final int FAINT = 0xFF9FC1C6;
  public static final int LINE = 0xFFD4E4E1;
  public static final int DANGER = 0xFFDC2626;
  public static final int DANGER_TINT = 0xFFFCEBEB;
  public static final int OK = 0xFF059669;
  public static final int OK_TINT = 0xFFE2F4EB;
  public static final int AMBER = 0xFFB45309;
  public static final int AMBER_TINT = 0xFFFBF1DD;
  public static final int GRAY_DOT = 0xFF9FB8BC;

  private static Typeface reg, bold;

  private Ui() {}

  public static int dp(Context c, float v) {
    return (int) (v * c.getResources().getDisplayMetrics().density + 0.5f);
  }

  public static Typeface font(Context c) {
    if (reg == null) reg = Typeface.createFromAsset(c.getAssets(), "fonts/tajawal_regular.ttf");
    return reg;
  }

  public static Typeface bold(Context c) {
    if (bold == null) bold = Typeface.createFromAsset(c.getAssets(), "fonts/tajawal_bold.ttf");
    return bold;
  }

  public static GradientDrawable round(Context c, int color, float rDp) {
    GradientDrawable g = new GradientDrawable();
    g.setColor(color);
    g.setCornerRadius(dp(c, rDp));
    return g;
  }

  public static GradientDrawable roundStroke(Context c, int fill, int stroke, float swDp, float rDp) {
    GradientDrawable g = round(c, fill, rDp);
    g.setStroke(dp(c, swDp), stroke);
    return g;
  }

  public static GradientDrawable grad(Context c, int a, int b, float rDp) {
    GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] {a, b});
    g.setCornerRadius(dp(c, rDp));
    return g;
  }

  public static GradientDrawable headerGrad(Context c, float bottomRadiusDp) {
    GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] {HEADER_A, HEADER_B});
    float r = dp(c, bottomRadiusDp);
    g.setCornerRadii(new float[] {0, 0, 0, 0, r, r, r, r});
    return g;
  }

  public static TextView tv(Context c, String text, float sp, int color, boolean isBold) {
    TextView t = new TextView(c);
    t.setText(text);
    t.setTextSize(sp);
    t.setTextColor(color);
    t.setTypeface(isBold ? bold(c) : font(c));
    t.setIncludeFontPadding(true);
    return t;
  }

  public static LinearLayout.LayoutParams lp(int w, int h) {
    return new LinearLayout.LayoutParams(w, h);
  }

  public static LinearLayout.LayoutParams lpm(Context c, int w, int h, float l, float t, float r, float b) {
    LinearLayout.LayoutParams p = lp(w, h);
    p.setMargins(dp(c, l), dp(c, t), dp(c, r), dp(c, b));
    return p;
  }

  public static LinearLayout col(Context c) {
    LinearLayout l = new LinearLayout(c);
    l.setOrientation(LinearLayout.VERTICAL);
    return l;
  }

  public static LinearLayout row(Context c) {
    LinearLayout l = new LinearLayout(c);
    l.setOrientation(LinearLayout.HORIZONTAL);
    l.setGravity(Gravity.CENTER_VERTICAL);
    return l;
  }

  public static LinearLayout card(Context c) {
    LinearLayout l = col(c);
    l.setBackground(round(c, CARD, 18));
    l.setElevation(dp(c, 3));
    int p = dp(c, 18);
    l.setPadding(p, p, p, p);
    return l;
  }

  public static Button btn(Context c, String text, boolean primary) {
    Button b = new Button(c);
    b.setText(text);
    b.setTextSize(15);
    b.setTypeface(bold(c));
    b.setAllCaps(false);
    b.setMinHeight(0);
    b.setMinimumHeight(0);
    b.setStateListAnimator(null);
    if (primary) {
      b.setBackground(grad(c, ACCENT, ACCENT2, 14));
      b.setTextColor(0xFFFFFFFF);
    }
    int pv = dp(c, 12), ph = dp(c, 16);
    b.setPadding(ph, pv, ph, pv);
    return b;
  }

  public static Button btnDanger(Context c, String text) {
    Button b = btn(c, text, false);
    b.setBackground(round(c, DANGER, 14));
    b.setTextColor(0xFFFFFFFF);
    return b;
  }

  public static Button btnGhost(Context c, String text) {
    Button b = btn(c, text, false);
    b.setBackground(roundStroke(c, CARD, LINE, 1, 12));
    b.setTextColor(ACCENT);
    b.setTextSize(13);
    return b;
  }

  public static EditText input(Context c, String hint) {
    EditText e = new EditText(c);
    e.setHint(hint);
    e.setHintTextColor(FAINT);
    e.setTextColor(INK);
    e.setTextSize(15);
    e.setTypeface(font(c));
    e.setSingleLine(true);
    e.setBackground(roundStroke(c, CARD, LINE, 1, 14));
    int p = dp(c, 14);
    e.setPadding(p, p, p, p);
    e.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
    return e;
  }

  public static TextView chip(Context c, String text, int textColor, int bgColor) {
    TextView t = tv(c, text, 11.5f, textColor, true);
    t.setBackground(round(c, bgColor, 20));
    int ph = dp(c, 10), pv = dp(c, 4);
    t.setPadding(ph, pv, ph, pv);
    return t;
  }

  public static View dot(Context c, int color, float sizeDp) {
    View v = new View(c);
    GradientDrawable g = new GradientDrawable();
    g.setShape(GradientDrawable.OVAL);
    g.setColor(color);
    v.setBackground(g);
    int s = dp(c, sizeDp);
    v.setLayoutParams(new LinearLayout.LayoutParams(s, s));
    return v;
  }

  public static TextView label(Context c, String text) {
    TextView t = tv(c, text, 12.5f, MUTED, true);
    return t;
  }
}
