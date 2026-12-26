import { execFileSync } from "node:child_process";
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { packager } from "@electron/packager";
import { prepareRuntime } from "./runtime.mjs";

const require = createRequire(import.meta.url);
const { name, productName, version, appId, main } = require("../package.json");
const electronVersion = require("electron/package.json").version;
const signingIdentity = process.env.MISO_MAC_SIGNING_IDENTITY;
const root = join(import.meta.dirname, "..");
const output = join(root, "release");
const targets = [
  { platform: "darwin", arch: "arm64" },
  { platform: "darwin", arch: "x64" },
  { platform: "win32", arch: "x64" },
];

async function stageApp(work, mac) {
  const app = join(work, "app");
  await mkdir(app);
  const packagedExecutable = mac ? `../../MacOS/${productName}` : `../../${productName}.exe`;
  const manifest = { name, productName, version, main, appId, packagedExecutable };
  await writeFile(join(app, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  for (const file of ["index.html", "bin/spawn-miso.cjs", "assets/miso-original-sprites.png",
    "assets/miso-original-sprites.json", "assets/miso-interactions.json"]) {
    await cp(join(root, file), join(app, file));
  }
  await cp(join(root, "dist"), join(app, "dist"), {
    recursive: true,
    filter: source => basename(source) !== "dev.js",
  });
  return app;
}

async function build({ platform, arch }) {
  const mac = platform === "darwin";
  const work = await mkdtemp(join(output, ".build-"));
  try {
    const dir = await stageApp(work, mac);
    const runtime = await prepareRuntime(platform, arch, work, join(output, ".cache"));
    const [folder] = await packager({
      dir, platform, arch, electronVersion,
      name: productName, executableName: productName, appVersion: version, appBundleId: appId,
      out: output, tmpdir: work, overwrite: true, prune: false, asar: false,
      download: { checksums: require("electron/checksums.json") },
      extraResource: [runtime],
      icon: join(import.meta.dirname, mac ? "miso.icns" : "miso.ico"),
      ...(mac ? {
        extendInfo: { LSUIElement: true, CFBundleIconFile: "miso.icns" },
        osxSign: {
          identity: signingIdentity || "-", identityValidation: Boolean(signingIdentity),
          preAutoEntitlements: false, continueOnError: false,
          // Ad-hoc signatures have no Team ID for hardened library validation.
          // Enable the hardened runtime when signing with a Developer ID.
          optionsForFile: file => ({
            hardenedRuntime: Boolean(signingIdentity),
            ...(file.endsWith("/cli-runtime/node") ? { entitlements: [] } : {}),
          }),
        },
      } : {
        win32metadata: {
          CompanyName: productName, FileDescription: productName, ProductName: productName, InternalName: name,
        },
      }),
    });
    const launcher = mac ? "spawn-miso" : "spawn-miso.cmd";
    await copyFile(join(import.meta.dirname, launcher), join(folder, launcher));
    if (mac) await chmod(join(folder, launcher), 0o755);
    for (const script of mac ? ["install.sh"] : ["install.ps1", "manager.cmd"]) {
      await copyFile(join(root, "install", script), join(folder, script));
    }
    const resources = join(folder, mac ? `${productName}.app/Contents/Resources` : "resources");
    for (const file of ["miso-original-sprites.png", "miso-original-sprites.json", "miso-interactions.json"]) {
      const source = await readFile(join(root, "assets", file));
      if (!source.equals(await readFile(join(resources, "app/assets", file)))) {
        throw new Error(`The packaged copy of ${file} differs from the source.`);
      }
    }
    const archive = join(output, `${name}-${version}-${platform}-${arch}.zip`);
    if (mac) {
      execFileSync("codesign", ["--verify", "--deep", "--strict", join(folder, productName + ".app")]);
      execFileSync("ditto", ["-c", "-k", "--keepParent", folder, archive]);
    } else {
      execFileSync("tar", ["--format=zip", "-cf", archive, "-C", output, basename(folder)]);
    }
    console.log(`Created ${folder} and ${archive}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const [target = process.platform === "darwin" ? "all" : "win", arch] = process.argv.slice(2);
const selected = targets.filter(item =>
  (target === "all" || target === (item.platform === "darwin" ? "mac" : "win")) && (!arch || arch === item.arch));
if (!selected.length) throw new Error("Choose mac arm64, mac x64, or win x64.");
if (process.platform !== "darwin" && selected.some(item => item.platform === "darwin")) {
  throw new Error("macOS bundles require a Mac for ad-hoc signing.");
}
await mkdir(output, { recursive: true });
for (const item of selected) await build(item);
