/** Prepare the NSS libraries bundled with @sparticuz/chromium on Linux. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";

export function ensureNssLibraries(root) {
  const libDir = join("/tmp", "al2023", "lib");
  if (!existsSync(join(libDir, "libnspr4.so"))) {
    mkdirSync(libDir, { recursive: true });
    const archive = join(root, "node_modules/@sparticuz/chromium/bin/al2023.tar.br");
    if (!existsSync(archive)) {
      console.error(`Chromium NSS archive missing: ${archive} — run npm ci.`);
      return null;
    }
    const tarPath = join("/tmp", "al2023.tar");
    writeFileSync(tarPath, brotliDecompressSync(readFileSync(archive)));
    execFileSync("tar", ["-xf", tarPath, "-C", join("/tmp", "al2023")], {
      stdio: "ignore",
    });
  }
  if (!existsSync(join(libDir, "libnspr4.so"))) return null;
  process.env.LD_LIBRARY_PATH = [libDir, process.env.LD_LIBRARY_PATH ?? ""]
    .filter(Boolean)
    .join(":");
  return libDir;
}
