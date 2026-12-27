import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const output = join(root, "release");
const { version, name, productName, appId } = createRequire(import.meta.url)("../package.json");
const tag = process.argv[2] ?? `v${version}`;
const prerelease = process.argv[3] === "--prerelease";
if (process.argv.length > 4 || (process.argv[3] && !prerelease)) {
  throw new Error("Usage: npm run release:prepare -- vMAJOR.MINOR.PATCH [--prerelease]");
}
if (!/^\d+\.\d+\.\d+$/.test(version) || tag !== `v${version}`) {
  throw new Error(`Expected a release tagged v${version}, received ${tag}.`);
}

const checksums = [];
for (const target of ["darwin-arm64", "darwin-x64", "win32-x64"]) {
  const file = `${name}-${version}-${target}.zip`;
  const archive = join(output, file);
  const resources = target.startsWith("darwin") ? `${productName}.app/Contents/Resources` : "resources";
  const path = `${productName}-${target}/${resources}/app/package.json`;
  // Linux runners use GNU tar, which does not read ZIP archives.
  const metadata = process.platform === "linux"
    ? execFileSync("unzip", ["-p", archive, path], { encoding: "utf8" })
    : execFileSync("tar", ["-xOf", archive, path], { encoding: "utf8" });
  const bundled = JSON.parse(metadata);
  if (bundled.version !== version || bundled.appId !== appId || bundled.productName !== productName) {
    throw new Error(`Wrong application metadata in ${file}.`);
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  checksums.push(`${hash.digest("hex")}  ${file}`);
}
for (const script of ["install.sh", "install.ps1"]) {
  await copyFile(join(root, "install", script), join(output, script));
}
await writeFile(join(output, "SHA256SUMS"), checksums.join("\n") + "\n");
// Local fixture for testing, excluded from the release upload list.
await writeFile(join(output, "latest.json"), JSON.stringify({ tag_name: tag, draft: false, prerelease }) + "\n");
console.log(`Prepared ${tag} in ${output}\n${checksums.join("\n")}`);
