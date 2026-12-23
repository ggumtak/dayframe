#!/usr/bin/env bash
# Installs the built APK on the running emulator and proves it starts: the JavaScript runtime must
# report a passing self-check, nothing may crash, and the sign-in screen must be on display.
set -euo pipefail

apk="$1"
out="${2:-smoke}"
package="com.ggumtak.dayframe"

# sys.boot_completed can precede delivery of BOOT_COMPLETED. Let receivers
# (including notification setup) finish before either APK is installed.
timeout -k 5s 90s bash -e -o pipefail -c '
  while true; do
    booted=$(adb shell getprop sys.boot_completed | tr -d "\r")
    [[ "$booted" == 1 ]] && break
    sleep 1
  done
  adb shell am wait-for-broadcast-idle
' || echo "::warning::Android boot or broadcast wait failed or timed out (status $?). Continuing with installation."

# The release comparison is opt-in and runs only on these PRs' disposable AVDs.
upgrade=false
if [[ "${GITHUB_ACTIONS:-}" == true && "${GITHUB_EVENT_NAME:-}" == pull_request &&
      ( "${GITHUB_HEAD_REF:-}" == feat/today-release-check || "${GITHUB_HEAD_REF:-}" == feat/bucket-sync-transfer ) ]]; then
  upgrade=true
  python3 -u .github/scripts/android-upgrade-check.py before "$out" "$apk"
fi
mkdir -p "$out"

# The runner hands the emulator over at sys.boot_completed, but on the API 37 image user 0 unlocks and BOOT_COMPLETED
# is posted to apps several seconds later. expo-notifications re-plans its stored alerts on that broadcast and drops one
# whose time has just passed but whose alarm Android is still holding (the 5 s minimum lead), which made the alert check
# miss now and then ("will not trigger in the future, removing" in logcat). Start only once the boot has finished.
for _ in $(seq 1 60); do
  [[ "$(adb shell getprop sys.user.0.ce_available | tr -d '\r')" == "true" ]] && break
  sleep 1
done
adb shell am wait-for-broadcast-idle > /dev/null 2>&1 || true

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

# Separate first launch from the later interaction sample. Runner timing is diagnostic only.
report_frames() {
  adb shell dumpsys gfxinfo "$package" framestats > "$out/$1-frames.txt" || return 0
  grep -E 'Total frames rendered:|Janky frames:|95th percentile:' "$out/$1-frames.txt" | head -3 | sed "s/^/$1 /" || true
}
report_frames launch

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
# Judged right after the drag check below (it fails the run then, unchanged), so a miss here still lets the drag check
# run and report on the same device.
alert_failure=""
grep -q "DAYFRAME_SELF_CHECK_BACKGROUND ok" "$out/logcat.txt" || alert_failure="The on-device alert and widget check did not pass."
[[ -n "$alert_failure" ]] || grep -q "Dayframe 알림 점검" "$out/notifications.txt" || alert_failure="The test alert is not in the notification shade."
[[ -n "$alert_failure" ]] || grep -q "com.ggumtak.dayframe" "$out/appwidget.txt" || alert_failure="The home-screen widget is not registered."
# When the alert did not show, keep what decides how its alarm was set: whether the app may set exact alarms (else
# expo-notifications falls back to an inexact one, which Android may hold back for minutes) and the alarm queue.
if [[ -n "$alert_failure" ]]; then
  adb shell cmd appops get "$package" SCHEDULE_EXACT_ALARM > "$out/exact-alarm.txt" 2>&1 || true
  adb shell dumpsys alarm > "$out/alarms.txt" 2>&1 || true
  echo "Exact alarms: $(tr -d '\r' < "$out/exact-alarm.txt" | head -1)"
  grep -B2 -A6 "$package" "$out/alarms.txt" | head -30 || true
  # The test alert dropped by a late re-plan of stored alerts (boot, update) rather than never set.
  grep "expo-notifications" "$out/logcat.txt" | tail -5 || true
fi
echo "--- Widget providers"
grep -A2 "com.ggumtak.dayframe" "$out/appwidget.txt" | head -6 || true

# Long-press drag on 할 일's rows, with real touches from outside the app (in-app injection is refused). It runs once
# the alert check is done (so the two do not compete for the device) but before that check is judged and before the
# slower checks (so none of them can hide it); its failures fail the run at the end. A link opens, in the app's own stack, the production rows (ScrollView,
# SectionCard, SortableList, TaskRow with its swipe, habit rows) with 16 sample rows: Alpha…Delta (tasks), Echo, Foxtrot
# (habits), then Golf…Papa; each run starts from that order at the top of the list.
drag_lines() { adb logcat -d -s ReactNativeJS:V | grep "DAYFRAME_SELF_CHECK_DRAG" | grep -v " trace " || true; }
open_drag() {
  adb shell am start -W -a android.intent.action.VIEW -d "dayframe://self-check-drag?run=$1" -n "$package/.MainActivity" > /dev/null
  for _ in $(seq 1 30); do
    drag_lines | grep -q "ready run=$1 " && { sleep 1; return 0; }
    sleep 0.5
  done
  return 1
}
# Centre and height (px) of the row whose accessibility label starts with $1, from the dump in $out/drag.xml.
row_of() {
  local bounds
  bounds="$(grep -o "content-desc=\"$1[^\"]*\"[^>]*bounds=\"[^\"]*\"" "${2:-$out/drag.xml}" | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -1)"
  [[ -n "$bounds" ]] || return 1
  read -r l t r b <<< "$(echo "$bounds" | tr -c '0-9' ' ')"
  echo "$(( (l + r) / 2 )) $(( (t + b) / 2 )) $(( b - t )) $l $r"
}
drag_failures=()
drag_expect() { # run, pattern that must appear, pattern that must not, description
  local lines
  for _ in $(seq 1 12); do
    lines="$(drag_lines | grep "run=$1 " || true)"
    grep -q "$2" <<< "$lines" && break
    sleep 0.5
  done
  if ! grep -q "$2" <<< "$lines"; then drag_failures+=("$4 (missing: $2)"); return; fi
  if [[ -n "$3" ]] && grep -q "$3" <<< "$lines"; then drag_failures+=("$4 (unexpected: $3)"); return; fi
  echo "Drag check: $4 — ok"
}
# The log is not cleared here: the self-check lines read further down are already in it. Each run has its own number.
has_motionevent=0
adb shell input 2>&1 | grep -q "motionevent" && has_motionevent=1
echo "--- Drag check (input motionevent available: $has_motionevent)"
# Holds the finger down at $1,$2 with a small jitter, waits past the long press, moves to $3,$4 in steps, lifts.
long_drag() {
  local x=$1 y=$2 tx=$3 ty=$4 cmd step
  if (( has_motionevent )); then
    cmd="input motionevent DOWN $x $y; input motionevent MOVE $(( x + 5 )) $(( y + 4 )); input motionevent MOVE $(( x + 2 )) $(( y + 1 )); sleep 0.6"
    for step in 1 2 3 4 5 6; do
      cmd+="; input motionevent MOVE $(( x + (tx - x) * step / 6 )) $(( y + (ty - y) * step / 6 ))"
    done
    cmd+="; sleep 0.3; input motionevent UP $tx $ty"
    adb shell "$cmd" || true
  else
    adb shell input draganddrop "$x" "$y" "$tx" "$ty" 1200 || true
  fi
}
# Holds the finger down at $1,$2, waits past the long press, moves to $3,$4 (an edge of the list), stays there 2.5 s for
# the list to scroll by itself, lifts.
edge_drag() {
  local x=$1 y=$2 tx=$3 ty=$4 cmd step
  cmd="input motionevent DOWN $x $y; sleep 0.6"
  for step in 1 2 3 4 5 6; do
    cmd+="; input motionevent MOVE $(( x + (tx - x) * step / 6 )) $(( y + (ty - y) * step / 6 ))"
  done
  cmd+="; sleep 2.5; input motionevent MOVE $tx $ty; input motionevent UP $tx $ty"
  adb shell "$cmd" || true
}
# A missing drop must reach the explicit edge assertion and the final failure report.
# Under pipefail a missing field otherwise exits here, before the calendar and checklist run.
drop_field() { drag_lines | grep "drop run=$1 " | tail -1 | grep -o "$2=[0-9]*" | cut -d= -f2 || true; }
if open_drag 1; then
  adb shell uiautomator dump /sdcard/drag.xml > /dev/null
  adb shell cat /sdcard/drag.xml > "$out/drag.xml"
  adb exec-out screencap -p > "$out/drag-start.png"
  if read -r ax ay ah al ar < <(row_of Alpha) && read -r bx by bh _ _ < <(row_of Bravo) \
    && read -r cx cy ch cl cr < <(row_of Charlie) && read -r dx dy dh _ _ < <(row_of Delta) \
    && read -r ex ey eh _ _ < <(row_of Echo); then
    echo "Rows (px): Alpha $ay, Bravo $by, Charlie $cy, Delta $dy, Echo $ey; height $ah"
    # (a) Hold Alpha (with jitter), drag it just past Charlie: it lands third.
    long_drag "$ax" "$ay" "$ax" "$(( cy + ch * 3 / 10 ))"
    drag_expect 1 "drop run=1 order=b,c,a,d,e,f" "hold run=1" "long press + drag moves the first row below the third"
    adb exec-out screencap -p > "$out/drag-after.png"
    # The lifted row's card is raised over the cards beside it (drawn over "Earlier" above and "Done" below); the drawing
    # itself is only in the screenshots, this asserts the card was told.
    if adb logcat -d -s ReactNativeJS:V | grep -q "DAYFRAME_SELF_CHECK_DRAG trace run=1 lift card=yes"; then
      echo "Drag check: the lifted row's card is raised over its neighbours — ok"
    else
      drag_failures+=("the lifted row's card was not raised over its neighbours")
    fi
    # (b) Hold Bravo and lift without moving: the hold action, no new order.
    open_drag 2 || drag_failures+=("run 2 did not open")
    if (( has_motionevent )); then
      adb shell "input motionevent DOWN $bx $by; sleep 0.8; input motionevent UP $bx $by" || true
    else
      adb shell input swipe "$bx" "$by" "$bx" "$by" 900 || true
    fi
    drag_expect 2 "hold run=2 key=b" "drop run=2" "long press released in place runs the hold action"
    # (c) A quick swipe to the right on Charlie completes it and does not pick it up.
    open_drag 3 || drag_failures+=("run 3 did not open")
    adb shell input swipe "$(( cl + (cr - cl) / 5 ))" "$cy" "$(( cl + (cr - cl) * 4 / 5 ))" "$cy" 160 || true
    drag_expect 3 "complete run=3 key=c" "drop run=3\|hold run=3" "quick horizontal swipe runs the row's swipe action"
    # (d) A quick upward swipe from Delta scrolls the list and does not reorder.
    open_drag 4 || drag_failures+=("run 4 did not open")
    adb shell input swipe "$dx" "$dy" "$dx" "$(( dy - 700 ))" 140 || true
    drag_expect 4 "scroll run=4 y=[1-9]" "drop run=4\|hold run=4" "quick vertical swipe scrolls"
    # (e) Move Echo to slot 1. Its centre travels by the heights of the three
    # displaced tasks (as in settleDistance). Aiming 30% above Bravo put the
    # release within 5 px of slot 0, inside API 37's observed 12 px overshoot.
    open_drag 5 || drag_failures+=("run 5 did not open")
    long_drag "$ex" "$ey" "$ex" "$(( ey - bh - ch - dh ))"
    drag_expect 5 "drop run=5 order=a,e,b,c,d,f" "" "a habit row is dragged among the task rows"
    # (f) and (g): a row held at an edge of the list scrolls it, and lands near that end. The list (16 rows) sits in a
    # viewport between a fixed bar and a fixed footer, as on 할 일.
    if (( has_motionevent )) && read -r _ lt lh ll lr < <(row_of drag-check-list); then
      lb=$(( lt + lh / 2 )); lt=$(( lt - lh / 2 )); lx=$(( (ll + lr) / 2 ))
      echo "List viewport (px): top $lt, bottom $lb"
      # (f) Scroll down a few rows, hold a row in the middle and keep it at the top edge: the list scrolls back up.
      open_drag 6 || drag_failures+=("run 6 did not open")
      adb shell input swipe "$lx" "$(( lt + 300 ))" "$lx" "$(( lt + 60 ))" 600 || true
      sleep 1.5
      before="$(drag_lines | grep "scroll run=6 " | tail -1 | grep -o 'y=[0-9]*' | cut -d= -f2 || true)"
      edge_drag "$lx" "$(( lt + 200 ))" "$lx" "$(( lt + 12 ))" &
      sleep 2.5
      adb exec-out screencap -p > "$out/drag-top-edge.png"
      wait
      drag_expect 6 "drop run=6 " "" "a row held at the top edge is dropped"
      index="$(drop_field 6 index)"; after="$(drop_field 6 scrollY)"
      echo "Top edge: scroll ${before:-?} -> ${after:-?}, landed at index ${index:-?}"
      if [[ -z "$before" || -z "$after" || -z "$index" ]] || (( before < 100 || after > before - 80 || index > 1 )); then
        drag_failures+=("holding a row at the top edge did not scroll the list up and land it at the top (scroll ${before:-?} -> ${after:-?}, index ${index:-?})")
      else
        echo "Drag check: a row held at the top edge scrolls the list up — ok"
      fi
      # (g) From the top, hold Bravo at the bottom edge: the list scrolls down and the row lands near the end.
      open_drag 7 || drag_failures+=("run 7 did not open")
      edge_drag "$bx" "$by" "$bx" "$(( lb - 12 ))"
      drag_expect 7 "drop run=7 " "" "a row held at the bottom edge is dropped"
      index="$(drop_field 7 index)"; count="$(drop_field 7 count)"; after="$(drop_field 7 scrollY)"
      echo "Bottom edge: scroll 0 -> ${after:-?}, landed at index ${index:-?} of ${count:-?}"
      if [[ -z "$after" || -z "$index" || -z "$count" ]] || (( after < 100 || index < count - 4 )); then
        drag_failures+=("holding a row at the bottom edge did not scroll the list down and land it near the end (scroll ${after:-?}, index ${index:-?}/${count:-?})")
      else
        echo "Drag check: a row held at the bottom edge scrolls the list down — ok"
      fi
    else
      drag_failures+=("the list viewport was not found for the edge scroll cases")
    fi
  else
    drag_failures+=("the sample rows were not found on screen")
  fi
else
  drag_failures+=("the drag check surface did not open")
fi
adb logcat -d > "$out/logcat-drag.txt"
echo "--- Drag check log"
grep "DAYFRAME_SELF_CHECK_DRAG" "$out/logcat-drag.txt" | sed 's/.*DAYFRAME_SELF_CHECK_DRAG/DRAG/' | tail -200 || true
[[ -z "$alert_failure" ]] || fail "$alert_failure"
# Reported at the very end, so the checks below still run when a drag case fails.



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
# The app reports "stopped" as soon as it asks; Android 17 (the app's own mode) can take a moment to write the global
# setting back, so wait up to 10 s for it before calling it left on (seen once: zen_mode still 1 right after "ok").
for _ in $(seq 1 10); do
  adb shell settings get global zen_mode > "$out/zen-mode.txt" || true
  grep -qx "0" <(tr -d '\r' < "$out/zen-mode.txt") && break
  sleep 1
done
grep -q "DAYFRAME_SELF_CHECK_DND ok" "$out/logcat.txt" || fail "A focus stretch did not switch Do Not Disturb on and off."
grep -qx "0" <(tr -d '\r' < "$out/zen-mode.txt") || fail "Do Not Disturb was left on after the focus check."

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

# Use actual Upcoming and the same private 157-row fixture. Check rendered content as well as
# the JS marker: returning through the launcher must keep the calendar visible and interactive.
calendar_dump() {
  adb shell uiautomator dump "/sdcard/calendar-$1.xml" > /dev/null
  adb shell cat "/sdcard/calendar-$1.xml" > "$out/calendar-$1.xml"
  adb exec-out screencap -p > "$out/calendar-$1.png"
}
open_drag calendar || fail "Upcoming did not mount."
calendar_dump week
grep -q 'Schedule 4' "$out/calendar-week.xml" || fail "The populated week did not appear."
read -r x y _ _ _ < <(row_of "연" "$out/calendar-week.xml") || fail "Missing Year tab."
adb shell dumpsys gfxinfo "$package" reset > /dev/null
adb shell input tap "$x" "$y"
drag_expect calendar "view=year jsFrameMs=" "" "Upcoming Week to Year"
calendar_dump year
grep -q '예정된 일 157개' "$out/calendar-year.xml" || fail "Year did not display all 157 entries."
for cycle in 1 2 3; do
  adb shell input keyevent KEYCODE_HOME
  sleep 1
  adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$package/.MainActivity"
  sleep 1
done
calendar_dump resumed
grep -q '예정된 일 157개' "$out/calendar-resumed.xml" || fail "Year lost on resume."
read -r x y _ _ _ < <(row_of "주" "$out/calendar-resumed.xml") || fail "Missing Week tab."
adb shell input tap "$x" "$y"
drag_expect calendar "view=week jsFrameMs=" "" "Upcoming Year to Week after three resumes"
drag_lines | grep 'run=calendar ' || true
calendar_dump back
read -r x y h _ _ < <(row_of "Schedule 4" "$out/calendar-back.xml") || fail "Week did not return."
adb shell input swipe "$x" "$(( y + h ))" "$x" "$(( y - 2 * h ))" 350
calendar_dump scrolled
grep -q 'Schedule ' "$out/calendar-scrolled.xml" || fail "Week blank after scrolling."
if grep -q 'content-desc="Schedule 1"' "$out/calendar-scrolled.xml"; then fail "Week did not scroll."; fi
adb shell dumpsys gfxinfo "$package" framestats > "$out/calendar-frames.txt"
grep -E 'Total frames rendered|Janky frames|95th percentile' "$out/calendar-frames.txt" | head -3 || true

if [[ "$upgrade" == true ]]; then
  python3 -u .github/scripts/android-upgrade-check.py after "$out" | tee "$out/upgrade-after.txt"
fi

# Production inline child, context menu and undo. Only mutations in the private test client are logged.
checklist_dump() {
  adb shell uiautomator dump /sdcard/checklist.xml > /dev/null
  adb shell cat /sdcard/checklist.xml > "$out/checklist-$1.xml"
}
open_drag checklist || fail "Checklist sample did not mount."
checklist_dump open
read -r x y h left right < <(row_of "Checklist step 완료" "$out/checklist-open.xml") || fail "Missing child checkbox."
adb shell dumpsys gfxinfo "$package" reset > /dev/null
adb shell input swipe "$x" "$y" "$(( right - 10 ))" "$y" 180
if (( has_motionevent )) && adb shell input 2>&1 | grep -q 'CANCEL'; then
  adb shell "input motionevent DOWN $x $y; input motionevent CANCEL $x $y"
  echo "Checklist touch cancel sent."
fi
adb shell input swipe "$x" "$y" "$x" "$y" 800
drag_expect checklist "open=true menu=true" "complete run=" "holding a child opens only its menu"
checklist_dump menu
adb exec-out screencap -p > "$out/checklist-menu.png"
grep -q "이름 수정" "$out/checklist-menu.xml" && grep -q "세부 설정 열기" "$out/checklist-menu.xml" || fail "Missing child edit actions."
adb shell input keyevent KEYCODE_BACK
sleep 1
adb shell input tap "$x" "$y"
drag_expect checklist "complete run=checklist key=child" "" "a tap checks the child"
checklist_dump checked
read -r ux uy _ _ _ < <(row_of "실행 취소" "$out/checklist-checked.xml") || fail "Missing child Undo."
adb shell input tap "$ux" "$uy"
drag_expect checklist "undo run=checklist key=child" "" "Undo restores the same child"
checklist_dump restored
read -r x y h _ _ < <(row_of "Checklist step 완료" "$out/checklist-restored.xml") || fail "Child did not return."
adb shell input swipe "$x" "$y" "$x" "$(( y - 2 * h ))" 190
drag_expect checklist "scroll run=checklist y=[1-9]" "" "swiping on a child scrolls the list"
drag_lines | grep "run=checklist " > "$out/checklist.txt"
[[ "$(grep -c 'complete run=' "$out/checklist.txt")" == 1 && "$(grep -c 'undo run=' "$out/checklist.txt")" == 1 ]] \
  || fail "A gesture also completed another task."
report_frames checklist

# 명상: the app's own transport against the real player, with a made-up owner, no account and no network
# (features/selfCheck/meditationSteps.ts). Each link runs one step and logs one line; a missing line is a failure.
med_step() { # <step> [seconds to wait] [soft]
  adb shell am start -W -a android.intent.action.VIEW -d "dayframe://self-check-drag?run=meditation-$1" -n "$package/.MainActivity" > /dev/null
  local line="" _
  for _ in $(seq 1 "${2:-60}"); do
    line="$(adb logcat -d -s ReactNativeJS:V | grep -oE "DAYFRAME_SELF_CHECK_MEDITATION $1 (ok|fail).*" | tail -1 || true)"
    [[ -n "$line" ]] && break
    sleep 1
  done
  echo "${line:-meditation $1: no answer}"
  [[ "${3:-}" == soft ]] && return
  [[ "$line" == *" $1 ok "* ]] || med_fail "$1: ${line:-no answer}"
}
med_file() { # A failure is reported at the end, with the other failures.
  local line
  line="$(med_step "$1" "$2" soft)"
  echo "$line"
  [[ "$line" == *" $1 ok "* ]] && return
  drag_failures+=("Meditation $line")
  adb logcat -d | grep -E "DayframeMeditation|NuMediaExtractor|MP3Extractor|mediaextractor" | tail -40 | tee -a "$out/meditation-import.txt" || true
}
med_fail() {
  adb logcat -d > "$out/logcat.txt"
  adb shell dumpsys activity services "$package" > "$out/meditation-services.txt" || true
  adb shell dumpsys audio > "$out/meditation-audio.txt" || true
  adb exec-out screencap -p > "$out/meditation-failure.png" || true
  grep -E "DayframeMeditation|AudioHardening|AudioTrack|ForegroundService" "$out/logcat.txt" | tail -40 || true
  if [[ "$1" == *"audio position"* ]]; then
    echo "::error::The emulator's audio output did not advance. This is not skipped. If the player is not at fault, start PulseAudio with a null sink on the runner and take -noaudio out of build-android-apk.yml."
  fi
  for failure in "${drag_failures[@]}"; do echo "::error::Drag check: $failure"; done
  fail "Meditation: $1"
}
# Each of these reads a whole dump first: a pipe that `grep -q` closes early would look like a failure here.
# In the foreground as media playback.
med_playing() {
  local dump; dump="$(adb shell dumpsys activity services "$package" | tr -d '\r' | grep -A40 "ServiceRecord{.*MeditationAudioService" || true)"
  grep -qE "isForeground=true.*foregroundId=42370 types=(0x)?0*2( |$)" <<< "$dump"
}
med_service() { local dump; dump="$(adb shell dumpsys activity services "$package")"; grep -q "ServiceRecord{.*MeditationAudioService" <<< "$dump"; }
med_notified() { local dump; dump="$(adb shell dumpsys notification --noredact)"; grep -qE "NotificationRecord\(.*pkg=$package .*id=42370 " <<< "$dump"; }
med_focus() { local dump; dump="$(adb shell dumpsys audio | tr -d '\r' | sed -n '/Audio Focus stack entries/,/^ *$/p')"; grep -q "pack: $package" <<< "$dump"; }
med_gone() { # Nothing may stay behind.
  sleep 2
  if med_service; then med_fail "$1: the service is still there"; fi
  if med_notified; then med_fail "$1: the notification is still there"; fi
  if med_focus; then med_fail "$1: the audio focus is still held"; fi
}
# From Android 16 on, the system logs playback that it would silence because the app looks inactive. Killing the app while it
# plays, as med_reopen does, logs the same line: the service is gone a moment before the sound. Only that one is left out.
med_since="01-01 00:00:00.000"
med_muted() { # <when>
  local lines
  lines="$(adb logcat -d -v threadtime -T "$med_since" | grep "AudioHardening.*$package" || true)"
  if [[ -n "$lines" ]]; then echo "$lines"; med_fail "$1: Android says it would silence the sound"; fi
}
med_reopen() {
  med_muted "before the restart"
  adb shell am force-stop "$package"
  sleep 2
  med_since="$(adb shell "date '+%m-%d %H:%M:%S.000'" | tr -d '\r')"
  adb shell am start -W -n "$package/.MainActivity" > /dev/null
  local pid _
  for _ in $(seq 1 45); do
    pid="$(adb shell pidof "$package" | tr -d '\r' || true)"
    if [[ -n "$pid" && -n "$(adb logcat -d --pid="$pid" -s ReactNativeJS:V | grep -E "DAYFRAME_SELF_CHECK (ok|fail)" || true)" ]]; then sleep 3; return; fi
    sleep 1
  done
  med_fail "the app did not start again"
}
med_tap() { # <text>: a button of the notification, which may be folded.
  local where left top right bottom
  adb shell cmd statusbar expand-notifications
  sleep 2
  adb shell uiautomator dump /sdcard/shade.xml > /dev/null 2>&1 || return 1
  adb shell cat /sdcard/shade.xml > "$out/meditation-shade.xml"
  where="$(grep -oE "text=\"$1\"[^>]*class=\"android.widget.Button\"[^>]*bounds=\"[^\"]*\"" "$out/meditation-shade.xml" | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | head -1)" || return 1
  read -r left top right bottom <<< "$(tr -c '0-9' ' ' <<< "$where")"
  adb shell input tap $(( (left + right) / 2 )) $(( (top + bottom) / 2 ))
  sleep 3
}

adb logcat -d > "$out/before-meditation-logcat.txt"
adb logcat -c
med_reopen
med_step start
med_playing || med_fail "start: no media playback service in the foreground"
med_focus || med_fail "start: no audio focus"
med_notified || med_fail "start: no notification"
med_step pause
if med_playing; then med_fail "pause: the service stayed in the foreground"; fi
if med_focus; then med_fail "pause: the audio focus is still held"; fi
med_step resume
# Long enough in the background for a whole minute to reach the disk, then the process is killed.
adb shell input keyevent KEYCODE_HOME
sleep 66
med_playing || med_fail "home: the service stopped in the background"
med_reopen
med_step recover
med_gone recover
med_reopen
med_step empty
med_step natural 100
med_gone natural
# Imported music. One refused file does not hide what happens to the next.
med_file import 90
med_file formats 90
med_file many 110
med_file mp3 90
med_file vbr 90
med_file long 120
med_file m4a 120
# Screen off and Doze for a whole session: fade, silence, bells, natural end. The player logs the loudest sample of
# every second only while this property is set.
adb shell setprop log.tag.DayframeMeditation DEBUG
med_step timeline
adb shell input keyevent KEYCODE_SLEEP
adb shell dumpsys battery unplug > /dev/null
sleep 5
adb shell dumpsys deviceidle force-idle || echo "::warning::This image would not enter Doze."
sleep 215
med_playing || med_fail "silence: the service stopped with the screen off"
med_muted silence
med_notified || med_fail "silence: the notification is gone"
adb shell dumpsys power | grep -E "mWakefulness=|mIsPlugged" | tr -d '\r' | sort -u || true
adb shell dumpsys power > "$out/meditation-power.txt" || true
sleep 95
adb logcat -d -v epoch -s DayframeMeditation:D > "$out/meditation-seconds.txt"
adb shell dumpsys deviceidle unforce > /dev/null || true
adb shell dumpsys battery reset
adb shell setprop log.tag.DayframeMeditation INFO
grep -q "mWakefulness=Awake" "$out/meditation-power.txt" && med_fail "silence: the screen was not off"
python3 .github/scripts/android-meditation-seconds.py < "$out/meditation-seconds.txt" || med_fail "silence: wrong sound or bells"
med_gone silence
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
sleep 2
med_step finished
# The buttons in the shade. Android's shade differs by version, so a button that cannot be found or tapped only warns.
med_step shade
if med_tap 일시정지 && ! med_playing; then
  echo "The shade's pause works."
  if med_tap 이어하기 && med_playing; then echo "The shade's resume works."
  else echo "::warning::The meditation could not be resumed from the shade; see meditation-shade.xml."; fi
else echo "::warning::The meditation could not be paused from the shade; see meditation-shade.xml."; fi
adb exec-out screencap -p > "$out/meditation-shade.png"
adb shell cmd statusbar collapse
med_step erase
med_gone erase
adb logcat -d > "$out/meditation-logcat.txt"
grep -E "refused by|opened after|playback did not start|output or decoder stalled" "$out/meditation-logcat.txt" || true
if grep -E -A8 "FATAL EXCEPTION|ANR in $package" "$out/meditation-logcat.txt"; then med_fail "a crash or a hang in the log"; fi
med_muted "since the last restart"
grep "DAYFRAME_SELF_CHECK_MEDITATION" "$out/meditation-logcat.txt" > "$out/meditation.txt"

if (( ${#drag_failures[@]} )); then
  for failure in "${drag_failures[@]}"; do echo "::error::Drag check: $failure"; done
  exit 1
fi

echo "Smoke test passed."
