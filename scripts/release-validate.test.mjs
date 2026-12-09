import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { validateRelease } from "./release-validate.mjs";

const check = (version) => validateRelease(`v${version}`, version, version, version);

void describe("release metadata validation", () => {
  void it("accepts stable, prerelease and build metadata", () => {
    assert.deepEqual(check("1.2.3"), { prerelease: false });
    assert.deepEqual(check("0.2.0-rc.1+build.01"), { prerelease: true });
    assert.deepEqual(check("0.1.0+build"), { prerelease: false });
  });
  void it("rejects malformed tags and numeric leading zeros", () => {
    for (const tag of [
      undefined,
      "1.2.3",
      "v01.2.3",
      "v1.2",
      "v1.2.3-01",
      "v1.2.3-",
      "v1.2.3+",
      "v1.2.3\nmalicious",
      "v1.2.3\n",
    ]) {
      assert.throws(() => validateRelease(tag, "1.2.3", "1.2.3", "1.2.3"));
    }
  });
  void it("rejects tag, package and lockfile mismatches", () => {
    assert.throws(() => validateRelease("v1.2.3", "1.2.4", "1.2.4", "1.2.4"));
    assert.throws(() => validateRelease("v1.2.3", "1.2.3", "1.2.4", "1.2.3"));
    assert.throws(() => validateRelease("v1.2.3", "1.2.3", "1.2.3", undefined));
  });
  void it("CLI emits safe output for GitHub and fails closed on mismatch", () => {
    const dir = mkdtempSync(join(tmpdir(), "organum-release-test-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "1.2.3-rc.1" }));
      writeFileSync(
        join(dir, "package-lock.json"),
        JSON.stringify({
          version: "1.2.3-rc.1",
          packages: { "": { version: "1.2.3-rc.1" } },
        }),
      );
      const output = join(dir, "output");
      const script = resolve("scripts/release-validate.mjs");
      const run = (tag) =>
        spawnSync(process.execPath, [script], {
          cwd: dir,
          env: { ...process.env, RELEASE_TAG: tag, GITHUB_OUTPUT: output },
          encoding: "utf8",
        });
      assert.equal(run("v1.2.3-rc.1").status, 0);
      assert.equal(readFileSync(output, "utf8"), "prerelease=true\n");
      assert.equal(run("v1.2.4").status, 1);
      assert.equal(readFileSync(output, "utf8"), "prerelease=true\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
