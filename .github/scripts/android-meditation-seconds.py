#!/usr/bin/env python3
"""Checks the player's own log of a five-minute meditation (`second <n> peak <p>`, logcat -v epoch) from stdin: the
background plays one minute, fades for two and is then exactly silent, with a bell at every minute and one at the end,
each at its real time. Says nothing about how the background sounds, so the sound files may change."""
import re
import sys

LINE = re.compile(r"^\s*(\d+\.\d+)\s.*second (\d+) peak (\d+)\s*$")
seen = {int(m[2]): (float(m[1]), int(m[3])) for m in map(LINE.match, sys.stdin) if m}


def need(ok, message):
    if not ok:
        sys.exit("Meditation timeline: " + message)


# The last second is never followed by another one, so it has no line.
need(sorted(seen) == list(range(299)), f"seconds missing or repeated, {len(seen)} of 299")
peak = {second: value for second, (_, value) in seen.items()}
bells = [60, 120, 180, 240]
rings = {second for bell in bells for second in range(bell - 1, bell + 4)}

need(all(peak[s] > 100 for s in range(1, 59)), "the background was silent in the first minute")
early = max(peak[s] for s in range(64, 90))
late = max(peak[s] for s in range(165, 178))
need(0 < late < early / 4, f"the background did not fade, {early} then {late}")
loud = [s for s in range(180, 295) if s not in rings and peak[s]]
need(not loud, f"not silent at seconds {loud[:10]}")
for bell in bells + [295]:
    top = max(peak[s] for s in range(bell, bell + 3))
    need(top > 2000, f"no bell at second {bell}, {top}")
    need(bell < 180 or top < 13000, f"the bell at second {bell} is too loud for the silence, {top}")

# A line is written when the next second is mixed, a fraction of a second before it is heard.
start = seen[5][0] - 5
drift = max(abs(at - start - second) for second, (at, _) in seen.items() if second >= 5)
need(drift < 1.5, f"{drift:.1f} s away from the clock")
print(f"Meditation timeline ok: faded {early} to {late}, silent, bells at {bells} and the end, {drift:.2f} s from the clock.")
