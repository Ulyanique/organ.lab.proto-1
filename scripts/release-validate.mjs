#!/usr/bin/env node
/** Validate release metadata before building or writing to GitHub. */
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// SemVer 2.0.0: prerelease numeric identifiers may not have leading zeroes;
// build identifiers may. A leading v belongs to the Git tag, not the version.
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function validateRelease(tag, version, lockVersion, lockRootVersion) {
  if (typeof tag !== "string" || !tag.startsWith("v")) {
    throw new Error("Release tag must be v followed by a SemVer version");
  }
  const match = SEMVER.exec(tag.slice(1));
  if (!match || match[0] !== tag.slice(1))
    throw new Error("Release tag must be v followed by a valid SemVer version");
  if (
    tag.slice(1) !== version ||
    version !== lockVersion ||
    version !== lockRootVersion
  ) {
    throw new Error("Tag, package.json and package-lock.json versions must match");
  }
  return { prerelease: Boolean(match[4]) };
}

function main() {
  const tag = process.env.RELEASE_TAG;
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const { prerelease } = validateRelease(
    tag,
    pkg.version,
    lock.version,
    lock.packages?.[""]?.version,
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `prerelease=${prerelease}\n`);
  }
  console.log(`Validated ${tag} (prerelease: ${prerelease})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`release-validate: ${error.message}`);
    process.exitCode = 1;
  }
}
