package com.ecomed.driver;

import android.app.Application;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;

// Initializes Firebase by hand (no google-services plugin). These are public client identifiers.
public class App extends Application {
  @Override public void onCreate() {
    super.onCreate();
    try {
      if (FirebaseApp.getApps(this).isEmpty()) {
        FirebaseOptions o = new FirebaseOptions.Builder()
            .setApiKey("AIzaSyC2e5mUkW5CEdLYGWIVvwGFNxFw_DPUGHY")
            .setApplicationId("1:1071064627340:android:48ef232f7767d2745ba3a9")
            .setProjectId("eco-med-driver")
            .setGcmSenderId("1071064627340")
            .build();
        FirebaseApp.initializeApp(this, o);
      }
    } catch (Exception ignored) {}
  }
}
