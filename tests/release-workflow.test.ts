import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

interface Step { name?: string; run?: string }
const workflow = parse(readFileSync(new URL("../.github/workflows/build-android-apk.yml", import.meta.url), "utf8")) as {
  jobs: Record<string, { steps: Step[] }>;
};
const step = (job: string, name: string) => {
  const found = workflow.jobs[job].steps.find((item) => item.name === name);
  assert.ok(found?.run, job + ": " + name);
  return found.run;
};

/** Runs the build job's "Resolve version" step with a stand-in `gh` that reports `latest` as the latest release. */
function resolve(version: string, latest: string | { error: string }) {
  const dir = mkdtempSync(join(tmpdir(), "dayframe-release-"));
  const gh = join(dir, "gh");
  writeFileSync(gh, typeof latest === "string"
    ? "#!/bin/bash\necho '" + latest + "'\n"
    : "#!/bin/bash\necho '" + latest.error + "' >&2\nexit 1\n");
  chmodSync(gh, 0o755);
  const result = spawnSync("bash", ["-e", "-c", step("build", "Resolve version")], {
    cwd: dir, encoding: "utf8",
    env: { ...process.env, PATH: dir + ":" + process.env.PATH, RELEASE: "true", RELEASE_TAG: "v" + version,
      GITHUB_REF_TYPE: "tag", RUNNER_TEMP: dir, GITHUB_ENV: join(dir, "env") },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

test("a release must have a higher versionCode than the latest release", () => {
  assert.equal(resolve("1.0.1", { error: "release not found" }).status, 0);
  assert.equal(resolve("1.0.1", "v1.0.0").status, 0);
  assert.equal(resolve("1.10.0", "v1.9.99").status, 0);
  // A re-run of the published version, or an older one, stops before anything is built.
  assert.match(resolve("1.0.1", "v1.0.1").output, /not higher than the latest release v1\.0\.1/);
  assert.equal(resolve("1.1.9", "v1.2.0").status, 1);
  // Anything but "no releases" is a failure, never a pass.
  assert.equal(resolve("2.0.0", { error: "HTTP 500" }).status, 1);
  assert.equal(resolve("2.0.0", "nightly").status, 1);
});

test("a release has no self-check, and the native unit tests run before every build", () => {
  const { env, steps } = workflow.jobs.build as { env: Record<string, string>; steps: Step[] };
  assert.match(env.EXPO_PUBLIC_SELF_CHECK, /^\$\{\{ !\(github\.ref_type == 'tag' \|\| .*inputs\.version != ''\)\) && '1' \|\| '' \}\}$/);
  const route = readFileSync(new URL("../apps/mobile/src/app/self-check-drag.tsx", import.meta.url), "utf8");
  assert.match(route, /process\.env\.EXPO_PUBLIC_SELF_CHECK === '1'\s[^:]*require\('@\/features\/selfCheck\/DragCheck'\)[^:]*: null;/);
  assert.match(step("build", "Test the meditation player, the live notification and what the widgets keep"), /:meditation-audio:testDebugUnitTest :focus-live-notification:testDebugUnitTest :widget-quick-add:testDebugUnitTest :resolution-wall:testDebugUnitTest/);
  const names = steps.map((item) => item.name);
  assert.ok(names.indexOf("Generate the Android project") < names.indexOf("Test the meditation player, the live notification and what the widgets keep"));
  assert.ok(names.indexOf("Test the meditation player, the live notification and what the widgets keep") < names.indexOf("Build the release APK"));
});

test("a published APK is never replaced and a failed signature check fails the step", () => {
  const publish = step("release", "Publish the GitHub Release");
  for (const line of publish.split("\n").filter((item) => item.includes("dayframe.apk") && item.includes("gh release"))) {
    assert.doesNotMatch(line, /--clobber/, line);
  }
  const verify = step("build", "Verify the APK");
  assert.match(verify, /^set -o pipefail$/m);
  assert.ok(verify.indexOf("set -o pipefail") < verify.indexOf("apksigner"));
});
