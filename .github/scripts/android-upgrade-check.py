"""Offline APK upgrade probe, only on a fresh, disposable GitHub Actions emulator.

The stock APK exposes no signed-out schedule editor. Check package-scoped file
retention separately from the candidate's in-memory TaskRows exercise.
"""
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET

APP = "com.ggumtak.dayframe"
TRANSFER = os.getenv("GITHUB_HEAD_REF") == "feat/bucket-sync-transfer"
if TRANSFER:
    BASE, CODE = "3.4.1", 30401
    DIGEST = "390bf40962f94a8cfd5fd49ab07ca769693c813517e3f96f015e2f5481eb6964"
else:
    BASE, CODE = "3.4.0", 30400
    DIGEST = "1e29280631ea1461f321ce6fd3e9f6e9b97c1ec8e5f3c3ef1867a3d71fa6ceab"
OLD = f"https://github.com/ggumtak/dayframe/releases/download/v{BASE}/dayframe.apk"
SIGNER = "fc8efebbee95242955461a1563aa7244c4a030712253fa9c734598863aff5403"
MARKER = f"/sdcard/Android/data/{APP}/files/synthetic-agenda.json"


def run(*args):
    return subprocess.check_output(args, timeout=100, text=True).strip()


def adb(*args):
    return run("adb", "-e", *args)


def shell(*args):
    return adb("shell", *args)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def offline():
    # The runner discards these AVDs without saving a snapshot. Simulate a
    # flight with both radios off throughout the run, including API 37's
    # delayed cellular registration. Never run on a connected phone.
    if shell("cmd", "connectivity", "airplane-mode") != "enabled":
        shell("cmd", "connectivity", "airplane-mode", "enable")
    shell("svc", "wifi", "disable")
    shell("svc", "data", "disable")
    # Fail closed before either APK is installed. The release checks OTA on launch.
    for _ in range(30):
        info = shell("dumpsys", "connectivity")
        if re.search(r"Active default network:\s*(none|null|-1)\b", info, re.I):
            return
        # Some images omit the active-network line. Fail closed on unreadable tables.
        if "Active default network:" not in info:
            routes = shell("ip", "route", "show", "table", "all") + "\n" + shell("ip", "-6", "route", "show", "table", "all")
            if "dev lo" in routes and "denied" not in routes.lower() and not re.search(r"^default ", routes, re.M):
                return
        time.sleep(1)
    shell("am", "force-stop", APP)
    raise RuntimeError("Cannot confirm offline emulator")


def verify_signer(output):
    # SDK versions label the same digest "Signer #1" or "V2 Signer:".
    # Require a digest and reject any additional, different certificates.
    values = re.findall(r"certificate SHA-256 digest:[ \t]*(\S+)", output)
    require(values, "No SHA-256 signer digest reported by apksigner")
    require({v.lower() for v in values} == {SIGNER}, "Signer differs from the 3.4.0 release")


def check_apk(apk, version, code):
    tools = sorted((pathlib.Path(os.environ["ANDROID_HOME"]) / "build-tools").glob("*/apksigner"))[-1].parent
    signature = run(tools / "apksigner", "verify", "--print-certs", apk)
    verify_signer(signature)
    info = run(tools / "aapt2", "dump", "badging", apk)
    require(f"package: name='{APP}' versionCode='{code}' versionName='{version}'" in info, "Unexpected APK")
    print(f"Verified {APP} {version}/{code} signer={SIGNER} sha256={hashlib.sha256(apk.read_bytes()).hexdigest()}")


def tree(name):
    for _ in range(4):
        shell("rm", "-f", "/sdcard/agenda.xml")
        shell("uiautomator", "dump", "/sdcard/agenda.xml")
        if shell("test -s /sdcard/agenda.xml && echo ready || echo missing") == "ready":
            break
        time.sleep(0.4)
    text = shell("cat", "/sdcard/agenda.xml")
    (out / (name + ".xml")).write_text(text)
    return ET.fromstring(text)


def point(root, label):
    for row in root.iter("node"):
        if row.get("content-desc") == label or row.get("text") == label:
            x, y, right, bottom = map(int, re.findall(r"\d+", row.attrib["bounds"]))
            return str((right + x) // 2), str((bottom + y) // 2)
    # TalkBack can merge a nested checkbox into its parent. TaskRow places it
    # 16 dp + half a 22 dp slot from the left, centered in these single-line rows.
    if label.endswith(" 완료"):
        title = label[:-3]
        for row in root.iter("node"):
            desc = row.get("content-desc", "")
            if desc == title or desc.startswith(title + ","):
                left, top, right, bottom = map(int, re.findall(r"\d+", row.attrib["bounds"]))
                density = int(re.findall(r"\d+", shell("wm", "density"))[-1]) / 160
                if right - left > 160 * density:
                    return str(round(left + 27 * density)), str((top + bottom) // 2)
    raise RuntimeError("Missing control " + label)


def frames(name):
    text = shell("dumpsys", "gfxinfo", APP, "framestats")
    (out / (name + ".txt")).write_text(text)
    print(name, re.findall(r"(?:Total frames rendered|Janky frames|95th percentile): [^\n]+", text)[:3])


def sign_in_probe(name):
    offline()
    launch = shell("am", "start", "-S", "-W", "-n", APP + "/.MainActivity")
    (out / (name + "-launch.txt")).write_text(launch)
    print(name, re.findall(r"(?:LaunchState|TotalTime|WaitTime): [^\n]+", launch))
    for i in range(10):
        time.sleep(1)
        screen = tree(name)
        if any(node.get("content-desc") == "계정 만들기로 전환" for node in screen.iter("node")):
            break
    x, y = point(screen, "계정 만들기로 전환")
    shell("dumpsys", "gfxinfo", APP, "reset")
    shell("input", "tap", x, y)
    time.sleep(1)
    point(tree(name + "-tap"), "로그인으로 전환")
    frames(name + "-tap")
    shell("am", "force-stop", APP)


def install(apk):
    require(APP not in shell("pm", "list", "packages", APP), "Requires a fresh AVD")
    check_apk(apk, "3.4.1", 30401)
    abi = shell("getprop", "ro.product.cpu.abilist")
    print("Emulator ABIs:", abi)
    if "arm64-v8a" not in abi.split(","):
        print("::warning::No ARM64 translation. No stock upgrade on this emulator.")
        return
    with tempfile.TemporaryDirectory() as tmp:
        old = pathlib.Path(tmp) / "old.apk"
        run("curl", "-fsSL", "--proto", "=https", "--retry", "2", "--max-time", "30", OLD, "-o", old)
        require(hashlib.sha256(old.read_bytes()).hexdigest() == DIGEST, "Unexpected baseline")
        check_apk(old, BASE, CODE)
        offline()
        print(adb("install", old))
        stamp = installation()
        (out / "installation.txt").write_text(stamp)
        sign_in_probe("stock")
        fixture = pathlib.Path(tmp) / "agenda.json"
        fixture.write_text(json.dumps([{"id": i, "title": f"Schedule {i+1}"} for i in range(157)]))
        try:
            shell("mkdir", "-p", str(pathlib.PurePosixPath(MARKER).parent))
            adb("push", fixture, MARKER)
            require(json.loads(shell("cat", MARKER)) == json.loads(fixture.read_text()), "Incomplete test data")
        except subprocess.CalledProcessError:
            print("::warning::Scoped storage did not allow a synthetic file. No retention claim.")
            return
        (out / "agenda.json").write_bytes(fixture.read_bytes())


def installation():
    details = shell("dumpsys", "package", APP)
    stamp = re.search(r"firstInstallTime=([^\n]+)", details)
    require(stamp, "No first installation time")
    return stamp[1].strip() + " " + shell("pm", "list", "packages", "-U", APP)


def verify():
    installed = shell("dumpsys", "package", APP)
    require("versionCode=30401 " in installed and "versionName=3.4.1" in installed, "Wrong installed version")
    if (out / "installation.txt").exists():
        require(installation() == (out / "installation.txt").read_text(), "Package UID or install time changed")
        print(f"{BASE} → 3.4.1 PR APK installed with original UID and first install time")
    if (out / "agenda.json").exists():
        require(json.loads(shell("cat", MARKER)) == json.loads((out / "agenda.json").read_text()), "Lost test data")
        print("Retained 157 synthetic records in package-specific storage across adb install -r")
    # The first smoke launch, permission checks and notifications are already complete.
    sign_in_probe("candidate")
    # Start the sign-in screen first, as the existing drag check does, then
    # deliver the test deep link to a running activity.
    shell("am", "start", "-W", "-n", APP + "/.MainActivity")
    time.sleep(4)
    shell("am", "start", "-W", "-a", "android.intent.action.VIEW", "-d",
          "dayframe://self-check-drag?run=completion", "-n", APP + "/.MainActivity")
    wait_log("count=157 first=smoke-0 second=smoke-1")
    time.sleep(2)
    # Avoid the top of the screen occupied by the notification smoke check.
    initial = tree("rows")
    a = point(initial, "Schedule 4 완료")
    b = point(initial, "Schedule 5 완료")
    shell("dumpsys", "gfxinfo", APP, "reset")
    # Lower row first, so a removal cannot move the second target out from under the tap.
    shell(f"input tap {b[0]} {b[1]}; sleep 0.12; input tap {a[0]} {a[1]}")
    wait_log("count=155 first=smoke-0 second=smoke-1")
    checked = tree("checked")
    undo = point(checked, "모두 취소")
    require(not any(row.get("content-desc") in {"Schedule 4 완료", "Schedule 5 완료"}
                    for row in checked.iter("node")), "Completed rows stayed on screen")
    shell("input", "tap", *undo)
    wait_log("count=157 first=smoke-0 second=smoke-1", 2)
    time.sleep(1)
    restored = tree("restored")
    point(restored, "Schedule 4 완료")
    point(restored, "Schedule 5 완료")
    frames("completion")
    shell("dumpsys", "gfxinfo", APP, "reset")
    _, _, width, height = map(int, re.findall(r"\d+", initial[0].attrib["bounds"]))
    for _ in range(3):
        shell("input", "swipe", str(width//2), str(height*3//4), str(width//2), str(height//4), "450")
        time.sleep(0.7)
    time.sleep(1)
    scrolled = tree("scrolled")
    require(point_from_scroll() and not any(row.get("content-desc") == "Schedule 4 완료"
                                            for row in scrolled.iter("node")), "No scroll offset reported")
    frames("list-scroll")
    print("157-row scroll, two checks and grouped undo passed")
    bucket_probe()


def bucket_probe():
    # The self-check route renders the real local store with two synthetic IDs.
    field, edit = "버킷리스트 입력", "버킷리스트 수정"
    empty, todo, done = "첫 번째 버킷리스트를 적어 보세요.", "Stars 완료", "Stars 완료 취소"

    def open_user(run):
        shell("am", "start", "-W", "-a", "android.intent.action.VIEW", "-d",
              "dayframe://self-check-drag?run=" + run, "-n", APP + "/.MainActivity")

    def screen(step, *labels, input_text=None, photo=False, absent=()):
        name = "bucket-" + step
        for _ in range(8):
            root = tree(name)
            nodes = [node for node in root.iter("node") if node.get("package") == APP]
            visible = {node.get(key) for node in nodes for key in ("content-desc", "text")}
            # An edited title remains in the row until save. Inspect just the focused input here.
            current = next((node.get("text") for node in nodes
                            if node.get("focused") == "true" and node.get("class") == "android.widget.EditText"), None)
            if set(labels) <= visible and not visible.intersection(absent) and (input_text is None or current == input_text):
                if photo:
                    png = subprocess.check_output(["adb", "-e", "exec-out", "screencap", "-p"], timeout=30)
                    (out / (name + ".png")).write_bytes(png)
                print(name, *labels)
                with (out / "bucket-log.txt").open("a") as trace:
                    print(name, *labels, file=trace)
                return root
            time.sleep(0.4)
        raise RuntimeError(f"{name}: missing {set(labels) - visible}, unexpected {visible.intersection(absent)}, "
                           f"focused input={current!r}")

    def tap(root, label):
        shell("input", "tap", *point(root, label))

    def submit(step, label, title):
        root = screen(step, label, input_text=title, photo=True)
        tap(root, label)
        # A transient emulator overlay can consume the tap. Only submit via the keyboard
        # if the same unsaved text is still focused after another UI dump.
        time.sleep(0.5)
        remaining = tree("bucket-" + step + "-after")
        if any(n.get("focused") == "true" and n.get("class") == "android.widget.EditText"
               and n.get("text") == title for n in remaining.iter("node")):
            print("bucket-" + step + " still focused after tap, using keyboard submit")
            shell("input", "keyevent", "KEYCODE_ENTER")

    open_user("bucket")
    tap(screen("a-empty", field, empty), field)
    screen("input", field, input_text="버킷리스트 입력")
    shell("input", "text", "Moon")
    submit("add", "추가", "Moon")
    tap(screen("added", "Moon 수정", "버킷리스트 1개"), "Moon 수정")
    # Keyboards differ in how they handle selectTextOnFocus. Clear the four original letters explicitly.
    screen("edit", edit, input_text="Moon")
    shell("input", "keyevent", "KEYCODE_MOVE_END", *["KEYCODE_DEL"] * 4)
    screen("cleared", edit, input_text="버킷리스트 입력")
    shell("input", "text", "Stars")
    submit("save", "저장", "Stars")
    tap(screen("edited", todo, photo=True, absent=("Moon 수정",)), todo)
    screen("completed", done)

    shell("am", "force-stop", APP)
    shell("am", "start", "-W", "-n", APP + "/.MainActivity")
    screen("restart", "계정 만들기로 전환")
    open_user("bucket")
    tap(screen("a-reloaded", done, photo=True), done)
    screen("unchecked", todo)
    open_user("bucket2")
    screen("b-empty", field, empty, photo=True, absent=(todo, done, "Stars 수정", "Stars"))
    open_user("bucket")
    screen("a-returned", todo)
    print("Bucket add, edit, completion, restart, reopen and account isolation passed")

    if TRANSFER:
        # The test never signs in or grants external storage access. Cross a process
        # boundary before reading the app-private file and again after importing it.
        offline()
        open_user("transfer-export")
        screen("transfer-export", "합성 파일 저장 완료")
        first, second = "바다 보기 완료 취소", "등산하기 완료"
        for step in ("transfer-import", "transfer-restart"):
            shell("am", "force-stop", APP)
            offline()
            shell("am", "start", "-W", "-n", APP + "/.MainActivity")
            screen(step + "-signed-out", "계정 만들기로 전환")
            open_user(step)
            root = screen(step, field, "버킷리스트 2개", "1개 완료", first, second,
                          photo=True, absent=(todo, done, "가방 챙기기", "삭제한 소망 수정"))
            require(int(point(root, first)[1]) < int(point(root, second)[1]), "Changed bucket order")
        open_user("transfer-rows")
        screen("transfer-rows", "가방 챙기기", photo=True, absent=(first, second, "바다 보기", "등산하기"))
        open_user("bucket")
        screen("a-after-transfer", todo, "버킷리스트 1개", absent=(first, second))
        print("Offline synthetic file export, duplicate-safe bucket import, restart and isolation passed")


def log():
    return adb("logcat", "-d", "-s", "ReactNativeJS:V")


def wait_log(message, count=1):
    for _ in range(100):
        if log().count("DAYFRAME_SELF_CHECK_DRAG sample " + message) >= count:
            return
        time.sleep(0.2)
    raise RuntimeError("Missing " + message)


def point_from_scroll():
    return re.search(r"DAYFRAME_SELF_CHECK_DRAG sample scroll=[1-9]", log())


if __name__ == "__main__":
    require(os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("GITHUB_EVENT_NAME") == "pull_request"
            and (TRANSFER or os.getenv("GITHUB_HEAD_REF") == "feat/today-release-check")
            and (shell("getprop", "ro.kernel.qemu") == "1" or shell("getprop", "ro.boot.qemu") == "1"),
            "Disposable Actions emulator required")
    out = pathlib.Path(sys.argv[2])
    if sys.argv[1] == "before":
        out.mkdir(parents=True, exist_ok=True)
        # Simulate network loss until the runner discards the AVD (-no-snapshot-save).
        # Never allow the installed release to contact its production feeds.
        offline()
        install(pathlib.Path(sys.argv[3]).resolve())
    else:
        try:
            verify()
        finally:
            (out / "agenda-log.txt").write_text("\n".join(
                x for x in log().splitlines() if "DRAG sample " in x or "DAYFRAME_SELF_CHECK_TRANSFER" in x))
