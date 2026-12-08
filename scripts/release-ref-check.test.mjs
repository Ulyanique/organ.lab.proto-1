import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

void describe("release ref check", () => {
  void it("accepts both tag types on default branch and rejects moved or unmerged tags", () => {
    const dir = mkdtempSync(join(tmpdir(), "organum-release-git-"));
    const script = resolve("scripts/release-ref-check.sh");
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: dir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    const run = (tag, sha) =>
      spawnSync("sh", [script], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          RELEASE_TAG: tag,
          DEFAULT_BRANCH: "main",
          GITHUB_SHA: sha,
          GITHUB_OUTPUT: join(dir, "output"),
        },
      });
    try {
      git("init", "--initial-branch=main");
      git("config", "user.email", "test@example.invalid");
      git("config", "user.name", "Release test");
      writeFileSync(join(dir, "test.txt"), "fixture\n");
      git("add", "test.txt");
      git("commit", "-m", "base");
      const base = git("rev-parse", "HEAD");
      git("update-ref", "refs/remotes/origin/main", base);
      git("tag", "v1.0.0");
      git("tag", "-a", "v1.0.1", "-m", "annotated");
      assert.equal(run("v1.0.0", base).status, 0);
      assert.equal(readFileSync(join(dir, "output"), "utf8"), `commit=${base}\n`);
      assert.equal(run("v1.0.1", git("rev-parse", "v1.0.1")).status, 0);
      const tree = git("rev-parse", "HEAD^{tree}");
      const unrelated = git("commit-tree", tree, "-m", "unmerged");
      assert.notEqual(run("v1.0.0", unrelated).status, 0);
      git("tag", "-f", "v1.0.0", unrelated);
      assert.notEqual(run("v1.0.0", base).status, 0);
      git("reset", "--hard", unrelated);
      assert.notEqual(run("v1.0.0", unrelated).status, 0);
      assert.notEqual(run("missing", unrelated).status, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
