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
  assert.match(result.stderr, /Expected a stable release tagged v/);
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
    const install = () => spawnSync("/bin/sh", [join(root, "install/install.sh")], { env, encoding: "utf8" });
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
    assert.match(result.stderr, /stable release/);
    assert.equal(existsSync(join(home, ".local/share/.miso-install.lock")), false);
    assert.equal(result.status, 1);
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
