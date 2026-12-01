# Eco Med Driver app (Android)

Native Android app (Java, no external deps). UI is built programmatically in
`src/com/ecomed/driver/` — MainActivity (login + shipments + tracking controls),
TrackingService (foreground GPS posting), Ui (design system), Api (HTTP).

Build (Linux, no Android Studio needed):
1. Android platform jar: dl.google.com/android/repository/platform-35_r02.zip
2. Build tools: dl.google.com/android/repository/build-tools_r34-linux.zip
3. Any javac (or ecj 3.32 jar on a JRE 11).

    aapt2 compile --dir res -o build/res.zip
    aapt2 link -o build/app-unaligned.apk -I $AJAR --manifest AndroidManifest.xml --java build/gen -A assets build/res.zip
    javac -source 8 -target 8 -cp $AJAR -d build/classes $(find src build/gen -name '*.java')
    d8 --min-api 24 --output build/dex $(find build/classes -name '*.class')
    # add classes.dex to app-unaligned.apk (stored), then zipalign -f 4, then apksigner sign

Signed APK goes to `assets/ecomed-driver.apk` (served at /download/driver-app).
The v2.0 signing key is new: v1 must be uninstalled before installing v2.0.
Keystore is NOT committed (public repo) — regenerate with keytool if lost.
