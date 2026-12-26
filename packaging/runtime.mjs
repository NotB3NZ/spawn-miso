import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Official Node.js LTS archives, pinned to their published SHA-256 checksums.
const version = "v24.24.0";
const checksums = {
  "darwin-arm64": "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  "darwin-x64": "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
  "win-x64": "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
};

export async function prepareRuntime(platform, arch, work, cache) {
  const windows = platform === "win32";
  const target = windows ? "win-x64" : `darwin-${arch}`;
  const base = `node-${version}-${target}`;
  const file = base + (windows ? ".zip" : ".tar.gz");
  const archive = join(cache, file);
  await mkdir(cache, { recursive: true });
  let data = await readFile(archive).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  const cached = Boolean(data);
  if (!cached) {
    console.log(`Downloading ${file}`);
    const response = await fetch(`https://nodejs.org/dist/${version}/${file}`, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`Node.js download failed for ${file} (HTTP ${response.status}).`);
    data = Buffer.from(await response.arrayBuffer());
  }
  if (createHash("sha256").update(data).digest("hex") !== checksums[target]) {
    throw new Error(`Node.js checksum mismatch. Remove ${archive} and retry.`);
  }
  if (!cached) await writeFile(archive, data);

  const runtime = join(work, "cli-runtime");
  const executable = windows ? "node.exe" : "bin/node";
  execFileSync("tar", ["-xf", archive, "-C", work, `${base}/${executable}`, `${base}/LICENSE`]);
  await mkdir(runtime);
  await rename(join(work, base, executable), join(runtime, windows ? "node.exe" : "node"));
  await rename(join(work, base, "LICENSE"), join(runtime, "LICENSE"));
  return runtime;
}
