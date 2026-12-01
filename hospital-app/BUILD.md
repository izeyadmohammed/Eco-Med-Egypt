# Eco Med Hospital app (Android)

WebView shell around https://eco-med.hostless.app (login, register, requests, tracking all use the site,
including its offline order queue). Native parts: session cookie backup in SharedPreferences, file chooser
(payment receipts, tax registry), location permission for the register page, offline retry screen,
"EcoMedHospitalApp/1.0" user agent. The server gives sessions with that user agent a 90 day sliding lifetime.

Build (no Gradle): aapt2 compile/link (build-tools 33.0.2, platform-33), ecj 3.32 (-8) to compile,
d8 --min-api 24, add classes.dex, zipalign -p 4, apksigner with the same keystore as the driver app
(Drive `ecomed-driver.keystore`, password in vault entry "Eco-Med driver keystore", alias `ecomed`).
Signed APK goes to `assets/ecomed-hospital.apk`, served at /download/hospital-app.
