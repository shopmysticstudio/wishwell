#!/usr/bin/env bash
# Phone test on an emulator (see .github/workflows/android.yml phone-test). Give it the debug app first
# (not shrunk, the control) and the release app second (shrunk by R8). Each passes when it installs,
# stays running with no crash in the log, and the on-phone idea model (MediaPipe, called from the page
# through the Capacitor bridge) writes its cache file.
set -u
PKG=com.shopmysticstudio.wishwell
adb wait-for-device
adb root > /dev/null 2>&1; sleep 3; adb wait-for-device
fail=0
for APK in "$@"; do
  echo "===== $APK ====="
  adb uninstall "$PKG" > /dev/null 2>&1
  adb install -r "$APK" || { fail=1; continue; }
  adb logcat -c
  adb shell am start -W -n "$PKG/.MainActivity"
  ok=0
  for i in $(seq 1 40); do
    sleep 5
    if ! adb shell pidof "$PKG" > /dev/null; then echo "Not running after $((i*5)) s"; break; fi
    size=$(adb shell "stat -c %s /data/data/$PKG/files/emb-cache-v2.bin 2>/dev/null" | tr -d '\r')
    if [ -n "$size" ] && [ "$size" -gt 1000 ]; then echo "Idea model cache written: $size bytes after $((i*5)) s"; ok=1; break; fi
  done
  echo "Files: $(adb shell ls -la /data/data/$PKG/files 2>&1 | tr '\n' ' ')"
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  echo "--- app log (pid $pid) ---"
  [ -n "$pid" ] && adb logcat -d --pid="$pid" | grep -vE "ChimeraConfigurator|ZappDownloader" | tail -60
  echo "--- idea model errors ---"
  adb logcat -d -s WishwellNative:W AndroidRuntime:E | tail -40
  echo "--- crashes anywhere ---"
  adb logcat -d | grep -E "FATAL EXCEPTION|ClassNotFoundException|NoSuchMethodError|NoSuchFieldError" | tail -20
  crash=$(adb logcat -d | grep -E "FATAL EXCEPTION|ClassNotFoundException|NoSuchMethodError|NoSuchFieldError" | grep -c "$PKG\|mediapipe\|getcapacitor")
  [ "$crash" != "0" ] && { echo "FAIL: crash in $APK"; fail=1; }
  [ "$ok" != "1" ] && { echo "FAIL: no idea model cache from $APK"; fail=1; }
  [ "$ok" = "1" ] && [ "$crash" = "0" ] && echo "PASS: $APK"
done
exit $fail
