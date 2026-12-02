#!/usr/bin/env bash
# Installs the built APK on the running emulator and proves it starts: the JavaScript runtime must
# report a passing self-check, nothing may crash, and the sign-in screen must be on display.
set -euo pipefail

apk="$1"
out="${2:-smoke}"
package="com.ggumtak.dayframe"
mkdir -p "$out"

adb install -r "$apk"
# Android 13+ asks before showing notifications; grant it so the alert check can run unattended.
adb shell pm grant "$package" android.permission.POST_NOTIFICATIONS || true
# Do Not Disturb access is a switch in the phone's settings; grant it so the focus-silence check can run.
adb shell cmd notification allow_dnd "$package" || true
# 다른 앱 위에 표시, so the timer pill can be seen on the home-screen capture below.
adb shell appops set "$package" SYSTEM_ALERT_WINDOW allow || true
adb logcat -c
adb shell am start -W -n "$package/.MainActivity"

for _ in $(seq 1 45); do
  if adb logcat -d -s ReactNativeJS:V | grep -q "DAYFRAME_SELF_CHECK"; then break; fi
  sleep 2
done
sleep 6

adb exec-out screencap -p > "$out/launch.png"
adb logcat -d > "$out/logcat.txt"
adb shell uiautomator dump /sdcard/window.xml > /dev/null
adb shell cat /sdcard/window.xml > "$out/window.xml"

echo "--- JavaScript log"
grep "ReactNativeJS" "$out/logcat.txt" | tail -40 || true
echo "--- Text on screen"
grep -o 'text="[^"]*"' "$out/window.xml" | sort -u | head -40 || true

fail() {
  echo "::error::$1"
  grep -E "AndroidRuntime|ReactNativeJS|FATAL" "$out/logcat.txt" | tail -80 || true
  exit 1
}

grep -q "FATAL EXCEPTION" "$out/logcat.txt" && fail "The app crashed on launch."
grep -q "DAYFRAME_SELF_CHECK ok" "$out/logcat.txt" || fail "The on-device self-check did not pass."
adb shell pidof "$package" > /dev/null || fail "The app is no longer running."
grep -q 'text="Dayframe"' "$out/window.xml" || fail "The sign-in screen is not showing."

# One interaction end to end: switching to sign-up must re-render the form.
bounds="$(grep -o 'content-desc="계정 만들기로 전환"[^>]*bounds="[^"]*"' "$out/window.xml" | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -1)"
[[ -n "$bounds" ]] || fail "The sign-up toggle is missing from the screen."
read -r left top right bottom <<< "$(echo "$bounds" | tr -c '0-9' ' ')"
adb shell input tap $(( (left + right) / 2 )) $(( (top + bottom) / 2 ))
sleep 2
adb shell uiautomator dump /sdcard/window.xml > /dev/null
adb shell cat /sdcard/window.xml > "$out/window-after-tap.xml"
adb exec-out screencap -p > "$out/after-tap.png"
grep -q 'content-desc="로그인으로 전환"' "$out/window-after-tap.xml" || fail "Tapping the sign-up toggle did not update the screen."

# The updater's download path needs the network, so a miss here is reported without failing the run.
for _ in $(seq 1 10); do
  adb logcat -d > "$out/logcat.txt"
  if grep -q "DAYFRAME_SELF_CHECK_DOWNLOAD" "$out/logcat.txt"; then break; fi
  sleep 2
done
grep "DAYFRAME_SELF_CHECK_DOWNLOAD" "$out/logcat.txt" | tail -1 || true
grep -q "DAYFRAME_SELF_CHECK_DOWNLOAD ok" "$out/logcat.txt" || echo "::warning::The on-device download check did not complete; see the smoke-test artifact."

# Ctrl+Backspace / Ctrl+Delete: injected key events must be taken before the IME and delete a word, while plain
# Backspace and Ctrl+Z still reach the field. "skipped" (the emulator would not take injected keys) only warns.
for _ in $(seq 1 10); do
  adb logcat -d > "$out/logcat.txt"
  if grep -q "DAYFRAME_SELF_CHECK_KEYS" "$out/logcat.txt"; then break; fi
  sleep 1
done
grep "DAYFRAME_SELF_CHECK_KEYS" "$out/logcat.txt" | tail -1 || true
grep -q "DAYFRAME_SELF_CHECK_KEYS fail" "$out/logcat.txt" && fail "Ctrl+Backspace word deletion did not pass on the device."
grep -q "DAYFRAME_SELF_CHECK_KEYS ok" "$out/logcat.txt" || echo "::warning::The on-device Ctrl+Backspace check did not run; see the smoke-test artifact."

# Alerts and the home-screen widget: a task alert scheduled by the app's own code must appear, and the
# widget must be registered with the system.
for _ in $(seq 1 15); do
  adb logcat -d > "$out/logcat.txt"
  if grep -q "DAYFRAME_SELF_CHECK_BACKGROUND" "$out/logcat.txt"; then break; fi
  sleep 2
done
grep "DAYFRAME_SELF_CHECK_BACKGROUND" "$out/logcat.txt" | tail -1 || true
adb shell dumpsys notification --noredact > "$out/notifications.txt" || true
adb shell dumpsys appwidget > "$out/appwidget.txt" || true
adb exec-out screencap -p > "$out/after-alert.png"
grep -q "DAYFRAME_SELF_CHECK_BACKGROUND ok" "$out/logcat.txt" || fail "The on-device alert and widget check did not pass."
grep -q "Dayframe 알림 점검" "$out/notifications.txt" || fail "The test alert is not in the notification shade."
grep -q "com.ggumtak.dayframe" "$out/appwidget.txt" || fail "The home-screen widget is not registered."
echo "--- Widget providers"
grep -A2 "com.ggumtak.dayframe" "$out/appwidget.txt" | head -6 || true

# Verify that the signed APK exposes the opt-in service to Android's accessibility settings.
adb shell cmd package query-services --brief -a android.accessibilityservice.AccessibilityService -p "$package" > "$out/focus-guard.txt"
grep -q 'FocusGuardService' "$out/focus-guard.txt" || fail "Android could not discover the focus guard."

# Focus silence: with access granted, a focus stretch must turn Do Not Disturb on, the native alarm must end
# it on time, and stopping by hand must end it too.
for _ in $(seq 1 25); do
  adb logcat -d > "$out/logcat.txt"
  if grep -q "DAYFRAME_SELF_CHECK_DND" "$out/logcat.txt"; then break; fi
  sleep 2
done
grep "DAYFRAME_SELF_CHECK_DND" "$out/logcat.txt" | tail -1 || true
adb shell settings get global zen_mode > "$out/zen-mode.txt" || true
grep -q "DAYFRAME_SELF_CHECK_DND ok" "$out/logcat.txt" || fail "A focus stretch did not switch Do Not Disturb on and off."
grep -qx "0" "$out/zen-mode.txt" || fail "Do Not Disturb was left on after the focus check."

# A routine run: the engine's own alarm must end a timed routine and start the next, and what was finished
# must be kept for the app. The focus timer check comes after it, since the two share one notification.
for _ in $(seq 1 30); do
  adb logcat -d > "$out/logcat.txt"
  if grep -q "DAYFRAME_SELF_CHECK_CHIP" "$out/logcat.txt"; then break; fi
  sleep 2
done
grep "DAYFRAME_SELF_CHECK_ROUTINE" "$out/logcat.txt" | tail -1 || true
grep -q "DAYFRAME_SELF_CHECK_ROUTINE ok" "$out/logcat.txt" || fail "A routine run did not move on by itself."
adb shell cmd package query-services --brief -a android.service.notification.NotificationListenerService -p "$package" > "$out/routine-listener.txt"
grep -q 'RoutineNotificationListener' "$out/routine-listener.txt" || fail "Android could not discover the routine notification listener."

# The focus timer: it must be in the shade on every Android, and from Android 16 the system must accept it for
# the status bar. The chip is drawn only while another app is in front, so go home before the screenshot.
grep "DAYFRAME_SELF_CHECK_CHIP" "$out/logcat.txt" | tail -1 || true
adb shell dumpsys notification --noredact > "$out/notifications-timer.txt" || true
grep -q "focus-live-timer" "$out/notifications-timer.txt" || fail "The focus timer is not in the notification shade."
adb shell input keyevent KEYCODE_HOME
sleep 4
adb exec-out screencap -p > "$out/status-bar-timer.png"
# The timer pill over other apps: reported, not enforced, since the window list reads differently per Android.
adb shell dumpsys window windows > "$out/windows.txt" || true
if grep -B2 -A12 "$package" "$out/windows.txt" | grep -q "APPLICATION_OVERLAY\|ty=2038\|type=2038"; then
  echo "Timer pill over other apps: shown"
else
  echo "::warning::The timer pill over other apps was not found in the window list; see status-bar-timer.png."
fi
adb shell cmd statusbar expand-notifications || true
sleep 2
adb exec-out screencap -p > "$out/shade-timer.png"
adb shell cmd statusbar collapse || true
if [[ "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" -ge 36 ]]; then
  grep -q "DAYFRAME_SELF_CHECK_CHIP ok" "$out/logcat.txt" || fail "Android did not accept the focus timer for the status bar."
  grep -q "PROMOTED_ONGOING" "$out/notifications-timer.txt" || fail "The focus timer was not promoted to a Live Update."
else
  grep -q "DAYFRAME_SELF_CHECK_CHIP skipped" "$out/logcat.txt" || fail "The focus timer check did not run."
fi

echo "Smoke test passed."
