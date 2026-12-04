# Eco Med Driver app (Android)

Native Android app (Java, no external deps). UI is built programmatically in
`src/com/ecomed/driver/` — MainActivity (login + shipments + tracking controls),
TrackingService (foreground GPS posting), OrderPollService (background new-order
notifications via JobScheduler every ~15 min), Ui (design system), Api (HTTP).

Build (Linux, no Android Studio needed):
1. Android platform jar: dl.google.com/android/repository/platform-35_r02.zip
2. Build tools: dl.google.com/android/repository/build-tools_r34-linux.zip
3. Any javac (or ecj 3.32 jar on a JRE 11).

    aapt2 compile --dir res -o build/res.zip
    aapt2 link -o build/app-unaligned.apk -I $AJAR --manifest AndroidManifest.xml --java build/gen -A assets build/res.zip
    javac -source 8 -target 8 -cp $AJAR -d build/classes $(find src build/gen -name '*.java')
    d8 --min-api 24 --output build/dex $(find build/classes -name '*.class')
    # add classes.dex to app-unaligned.apk (stored), then zipalign -f 4, then apksigner sign

Signed APK goes to the repo-root `assets/ecomed-driver.apk` (served at /download/driver-app).

Notes:
- v2.1 (versionCode 3): background notifications for new/cancelled orders
  (OrderPollService, polled — no Firebase), and the Api client now sends
  `X-Requested-With: EcoMed` (required by the server's CSRF middleware for POST).
- The signing key changes between v1, v2.0 and v2.1 — uninstall the old app
  before installing a newer one. The v2.1 keystore is NOT committed (public
  repo); it is backed up in the owner's Google Drive as `ecomed-driver.keystore`,
  and its password is in the vault entry "Eco-Med driver keystore".

v2.2 (versionCode 4): instant push via Firebase Cloud Messaging (project `eco-med-driver`).
- Build now uses Gradle (needed for the Firebase Messaging SDK): `gradle assembleRelease` with env
  ECOMED_KEYSTORE, ECOMED_KS_PASS, ECOMED_KEY_ALIAS=ecomed (same keystore as v2.1, so no uninstall needed).
  The old aapt2/d8 recipe above no longer applies. Firebase is initialized by hand in App.java.
- Server: lib/fcm.js signs a service-account JWT and calls FCM HTTP v1; set env FCM_SERVICE_ACCOUNT
  (service-account JSON). The app registers its device token at POST /api/driver/fcm-token; a new
  hospital request triggers a data push to all registered drivers. The 15-minute poll stays as fallback.

v2.3 (versionCode 5): قائمة الطلبات الجديدة + إصلاح زر التحديث.
- قسم «طلبات جديدة متاحة» يعرض الطلبات (pending) فور وصولها مع زر «قبول الطلب» داخل التطبيق
  (PATCH /api/requests/:id/status → transit)، فلم يعد القبول من الموقع فقط.
- زر «تحديث القائمة» يعرض حالة تحميل ويؤكد النجاح، ولم يعد يُتجاهل أثناء تحميل خلفي.
- القائمة تتحدث تلقائياً فور وصول إشعار FCM والتطبيق مفتوح (broadcast داخلي من EcoMedFcmService)،
  إضافة إلى التحديث الدوري كل 30 ثانية أثناء فتح التطبيق.

v2.4 (versionCode 7): قبول الطلب يشغّل التتبع تلقائياً + تغيير حالة الطلب من التطبيق.
- بعد نجاح «قبول الطلب» يبدأ TrackingService فوراً بدون ضغطة «بدء التتبع».
- عند فتح التطبيق أو تحديث القائمة ووجود شحنة transit بلا تتبع يعمل، يبدأ التتبع
  تلقائياً (يغطي القبول من الموقع أيضاً). الإيقاف اليدوي (من التطبيق أو من إشعار
  الخدمة) يمنع إعادة التشغيل التلقائي لنفس الشحنة حتى تخرج من حالة النقل.
- أزرار حالة على بطاقة الشحنة: «تأكيد الوصول للمنشأة» (arrived — يوقف التتبع عبر
  ACTION_ARRIVED في TrackingService) ثم «إتمام التسليم» (closed)، وهي نفس مراحل
  صفحة شركة النقل على الموقع. الشحنات arrived تظهر الآن في قائمة «شحناتي الحالية».
- لا تغيير في الخادم: كل المراحل تستخدم PATCH /api/requests/:id/status الموجود.
