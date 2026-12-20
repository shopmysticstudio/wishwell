#!/usr/bin/env bash
# Phone test for the shrunk release app on an emulator (see .github/workflows/android.yml phone-test).
# Passes when: it installs, the main screen stays up, no crash in the log, and the on-phone idea model
# (MediaPipe, called from the page through the Capacitor bridge) writes its cache file.
set -u
APK="$1"; PKG=com.shopmysticstudio.wishwell
adb wait-for-device
adb root > /dev/null 2>&1; sleep 2; adb wait-for-device
adb install -r "$APK" || exit 1
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity" || exit 1
ok=0
for i in $(seq 1 24); do
  sleep 5
  if ! adb shell pidof "$PKG" > /dev/null; then echo "The app is not running after $((i*5)) s"; break; fi
  size=$(adb shell "stat -c %s /data/data/$PKG/files/emb-cache-v2.bin 2>/dev/null" | tr -d '\r')
  if [ -n "$size" ] && [ "$size" -gt 1000 ]; then echo "Idea model cache written: $size bytes after $((i*5)) s"; ok=1; break; fi
done
echo "--- crashes and errors from the log ---"
adb logcat -d | grep -E "FATAL EXCEPTION|AndroidRuntime|$PKG|Capacitor|chromium.*Uncaught|ClassNotFound|NoSuchMethod|NoSuchField|MediaPipe|tflite" | tail -80
crash=$(adb logcat -d | grep -cE "FATAL EXCEPTION|ClassNotFoundException|NoSuchMethodError|NoSuchFieldError")
adb shell pidof "$PKG" > /dev/null && echo "App still running: yes" || echo "App still running: NO"
adb exec-out screencap -p > /tmp/phone-test.png && echo "Screenshot taken: $(stat -c %s /tmp/phone-test.png) bytes"
if [ "$crash" != "0" ]; then echo "FAIL: crash or missing class/method in the log"; exit 1; fi
if [ "$ok" != "1" ]; then echo "FAIL: the idea model never wrote its cache"; exit 1; fi
echo "PASS"
