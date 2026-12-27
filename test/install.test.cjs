const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

const root = join(__dirname, "..");
test("release preparation rejects a tag that does not match the application version", () => {
  const result = spawnSync(process.execPath, [join(root, "packaging/prepare-release.mjs"), "v999.0.0"],
    { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Expected a release tagged v/);
});

if (process.platform === "darwin") {
  function fixture(t) {
    const dir = mkdtempSync(join(tmpdir(), "Miso test "));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const home = join(dir, "home");
    const release = join(dir, "release");
    mkdirSync(home);
    mkdirSync(release);
    const arch = spawnSync("sysctl", ["-n", "hw.optional.arm64"], { encoding: "utf8" }).stdout.trim() === "1"
      ? "arm64" : process.arch;
    const file = "miso-spawn-0.1.0-darwin-" + arch + ".zip";
    const env = { ...process.env, PATH: "/usr/bin:/bin", SHELL: "/bin/zsh", MISO_TEST_HOME: home, MISO_RELEASE_DIR: release };
    const install = (...args) => spawnSync("/bin/sh", [join(root, "install/install.sh"), ...args], { env, encoding: "utf8" });
    writeFileSync(join(release, "latest.json"), JSON.stringify({ tag_name: "v0.1.0", draft: false, prerelease: false }));
    return { home, release, file, install, env };
  }

  test("an unrelated command cannot be replaced, even if it is outside PATH", t => {
    const { home, install } = fixture(t);
    const bin = join(home, ".local/bin");
    mkdirSync(bin, { recursive: true });
    const command = join(bin, "spawn-miso");
    writeFileSync(command, "other tool");
    const result = install();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Another command/);
    assert.equal(readFileSync(command, "utf8"), "other tool");
    assert.equal(existsSync(join(home, ".zshrc")), false);
  });

  test("a terminal hangup during cleanup cannot strand the installer lock", t => {
    const { home, release, install, env } = fixture(t);
    writeFileSync(join(release, "latest.json"), JSON.stringify({ tag_name: "v0.1.0", draft: true, prerelease: false }));
    const bin = join(home, "test-bin");
    mkdirSync(bin);
    // Deliver SIGHUP at the same point as closing the terminal while the stage is removed.
    writeFileSync(join(bin, "rm"), '#!/bin/sh\nkill -HUP "$PPID"\nexec /bin/rm "$@"\n', { mode: 0o700 });
    env.PATH = bin + ":" + env.PATH;
    const result = install();
    assert.match(result.stderr, /published release/);
    assert.equal(existsSync(join(home, ".local/share/.miso-install.lock")), false);
    assert.equal(result.status, 1);
  });

  test("a pre-release requires the exact requested tag and rejects drafts and unsafe versions", t => {
    const { home, release, install } = fixture(t);
    const metadata = { tag_name: "v0.1.0", draft: false, prerelease: true };
    const write = () => writeFileSync(join(release, "latest.json"), JSON.stringify(metadata));
    write();
    assert.match(install().stderr, /stable release/);
    assert.match(install("--version", "v0.1.1").stderr, /does not match/);
    assert.match(install("--version", "v0.1.0").stderr, /Missing release file SHA256SUMS/);
    for (const tag of ["0.1.0", "v0.1.0/../latest", "v0.1.0\nother", "v00.1.0"]) {
      assert.match(install("--version", tag).stderr, /Expected a vMAJOR/);
    }
    metadata.draft = true;
    write();
    assert.match(install("--version", "v0.1.0").stderr, /published release/);
    assert.equal(existsSync(join(home, ".local/share/miso-spawn")), false);
  });

  test("only an update with no stable release treats a GitHub 404 as a successful check", t => {
    const { home, install, env } = fixture(t);
    const bin = join(home, "test-bin");
    mkdirSync(bin);
    env.PATH = bin + ":" + env.PATH;
    delete env.MISO_RELEASE_DIR;
    delete env.MISO_TEST_HOME;
    const isolated = { ...env, HOME: home };
    const curl = join(bin, "curl");
    const mock = code => writeFileSync(curl, `#!/bin/sh\nprintf '%s' ${code}\n`, { mode: 0o700 });
    const script = join(root, "install/install.sh");
    const run = (...args) => spawnSync("/bin/sh", [script, ...args], { env: isolated, encoding: "utf8" });
    mock(404);
    assert.match(run("--version", "v0.1.0").stderr, /HTTP 404/);
    const rootDir = join(home, ".local/share/miso-spawn");
    const current = join(rootDir, "current");
    const launcher = join(home, ".local/bin/spawn-miso");
    mkdirSync(current, { recursive: true });
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    writeFileSync(join(rootDir, "owner"), "com.misospawn.desktop");
    const manager = join(rootDir, "manager.sh");
    for (const path of [manager, join(current, "install.sh")]) writeFileSync(path, readFileSync(script), { mode: 0o700 });
    require("node:fs").symlinkSync(manager, launcher);
    writeFileSync(join(current, "spawn-miso"), '#!/bin/sh\nif [ "$1" = update ]; then exit 70; fi\necho 0.1.0\n', { mode: 0o700 });
    writeFileSync(join(current, ".miso-files"), ".\n./.miso-files\n./install.sh\n./spawn-miso\n");
    const update = () => spawnSync(launcher, ["update"], { env: isolated, encoding: "utf8" });
    const result = update();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No stable release is available/);
    mock(503);
    assert.match(update().stderr, /HTTP 503/);
    assert.equal(existsSync(join(home, ".local/share/.miso-install.lock")), false);
    assert.ok(existsSync(launcher));
  });

  test("bad checksums, unsafe archive entries and pre-release tags leave no installation", t => {
    const { home, release, file, install } = fixture(t);
    const archive = join(release, file);
    const sums = join(release, "SHA256SUMS");
    writeFileSync(join(release, "outside.txt"), "outside");
    const zipped = spawnSync("zip", ["-q", file, "outside.txt"], { cwd: release });
    assert.equal(zipped.status, 0);
    writeFileSync(sums, "0".repeat(64) + "  " + file + "\n");
    assert.match(install().stderr, /SHA-256 mismatch/);
    const digest = createHash("sha256").update(readFileSync(archive)).digest("hex");
    writeFileSync(sums, digest + "  " + file + "\n");
    assert.match(install().stderr, /Unsafe archive paths/);
    writeFileSync(join(release, "latest.json"), JSON.stringify({ tag_name: "v0.1.1-beta", draft: false, prerelease: true }));
    assert.match(install().stderr, /stable release/);
    assert.equal(existsSync(join(home, ".local/share/miso-spawn")), false);
    assert.equal(existsSync(join(home, ".local/share/.miso-install.lock")), false);
  });
}
