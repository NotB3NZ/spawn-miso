const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, utimesSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const { promisify } = require("node:util");
const { defaults, parseChange, validatePreferences } = require("../dist/preferences.js");
const { parse } = require("../dist/cli/index.js");

const bin = join(__dirname, "../bin/spawn-miso.cjs");
const run = promisify(execFile);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "miso-config-"));
  const file = join(dir, "config.json");
  const env = { ...process.env, MISO_CONFIG_DIR: dir };
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (...args) => spawnSync(process.execPath, [bin, "config", ...args], {
    env, encoding: "utf8", timeout: 8000,
  });
  const show = () => JSON.parse(cli("show").stdout);
  return { dir, file, env, cli, show };
}

test("default preferences are complete and isolated across loads", () => {
  const expected = {
    size: 108, walkingSpeed: 64, runningSpeed: 192,
    interactions: { licking: true, petting: true, dragging: true, zoomies: true },
  };
  const preferences = defaults();
  assert.deepEqual(preferences, expected);
  preferences.interactions.zoomies = false;
  assert.deepEqual(defaults(), expected);
  assert.deepEqual(validatePreferences({}).preferences, expected);
  assert.deepEqual(validatePreferences({ size: 144, interactions: { petting: false } }).preferences, {
    ...expected, size: 144, interactions: { ...expected.interactions, petting: false },
  });
});

test("numeric limits are inclusive and file values are checked without type coercion", () => {
  for (const [key, min, max] of [["size", 54, 216], ["walkingSpeed", 16, 160], ["runningSpeed", 64, 320]]) {
    for (const value of [min, max]) assert.equal(parseChange(key, String(value)).value, value);
    for (const value of [min - 1, max + 1, NaN, Infinity, true, null, String(min)]) {
      const result = validatePreferences({ [key]: value });
      assert.equal(result.preferences[key], defaults()[key]);
      assert.match(result.warnings[0], new RegExp(key));
    }
  }
  const result = validatePreferences({ interactions: { licking: "false", dragging: false, unknown: false } });
  assert.equal(result.preferences.interactions.licking, true);
  assert.equal(result.preferences.interactions.dragging, false);
  assert.equal(result.warnings.length, 2);
  assert.deepEqual(validatePreferences({ interactions: null }).preferences, defaults());
});

test("config opens the TUI only on a terminal and persists edits across separate CLI invocations", t => {
  const { file, cli, show } = fixture(t);
  assert.equal(parse(["config"], true), "config");
  assert.equal(parse(["config"], false), "config show");
  assert.equal(cli().stdout, cli("show").stdout);
  assert.deepEqual(JSON.parse(readFileSync(file)), defaults());
  for (const [key, value] of [["size", "144"], ["walkingSpeed", "80"], ["runningSpeed", "240"],
    ["interactions.licking", "false"], ["interactions.dragging", "false"]]) {
    const result = cli("set", key, value);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /next launch/);
  }
  assert.deepEqual(show(), {
    size: 144, walkingSpeed: 80, runningSpeed: 240,
    interactions: { licking: false, petting: true, dragging: false, zoomies: true },
  });
  assert.equal(cli("reset").status, 0);
  assert.deepEqual(show(), defaults());
});

test("invalid commands never create or alter a preferences file", t => {
  const { file, cli } = fixture(t);
  assert.equal(cli("set", "size", "0").status, 1);
  assert.equal(existsSync(file), false);
  const original = '{"size": 72, "interactions": {"dragging": false}}';
  writeFileSync(file, original);
  for (const args of [["set", "size", "217"], ["set", "walkingSpeed", "NaN"], ["set", "runningSpeed", "63"],
    ["set", "interactions.licking", "0"], ["set", "interactions.unknown", "true"], ["set", "__proto__", "1"],
    ["set", "size"], ["reset", "extra"], ["unknown"]]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.length);
    assert.equal(readFileSync(file, "utf8"), original);
  }
});

test("malformed JSON is preserved on read and backed up before the first valid edit", t => {
  const { dir, file, cli, show } = fixture(t);
  const original = '{"size": 144,';
  writeFileSync(file, original);
  assert.deepEqual(show(), defaults());
  assert.match(cli("show").stderr, /Malformed JSON/);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.match(cli("set", "size", "54").stderr, /backed up/);
  assert.equal(show().size, 54);
  const backup = readdirSync(dir).find(name => name.startsWith("config.json.backup-"));
  assert.equal(readFileSync(join(dir, backup), "utf8"), original);
});

test("editing a partial file preserves valid and unfamiliar settings and reports invalid fields", t => {
  const { file, cli, show } = fixture(t);
  writeFileSync(file, JSON.stringify({
    size: 72, walkingSpeed: "fast", future: 8, interactions: { petting: false, future: true },
  }));
  const read = cli("show");
  assert.match(read.stderr, /walkingSpeed/);
  assert.match(read.stderr, /Unknown setting/);
  assert.equal(JSON.parse(read.stdout).walkingSpeed, 64);
  assert.equal(cli("set", "runningSpeed", "320").status, 0);
  assert.deepEqual(show(), { ...defaults(), size: 72, runningSpeed: 320, interactions: {
    ...defaults().interactions, petting: false,
  } });
  const saved = JSON.parse(readFileSync(file));
  assert.equal(saved.future, 8);
  assert.equal(saved.interactions.future, true);
});

test("simultaneous first-run edits publish complete JSON and retain every independent key", async t => {
  const { dir, file, env, show } = fixture(t);
  const edits = [["size", "216"], ["walkingSpeed", "16"], ["runningSpeed", "320"],
    ...Object.keys(defaults().interactions).map(key => ["interactions." + key, "false"])];
  const writes = edits.map(([key, value]) =>
    run(process.execPath, [bin, "config", "set", key, value], { env, timeout: 8000 }));
  let complete = false;
  const done = Promise.all(writes).finally(() => { complete = true; });
  while (!complete) {
    if (existsSync(file)) assert.equal(validatePreferences(JSON.parse(readFileSync(file))).warnings.length, 0);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  await done;
  assert.deepEqual(show(), {
    size: 216, walkingSpeed: 16, runningSpeed: 320,
    interactions: { licking: false, petting: false, dragging: false, zoomies: false },
  });
  assert.deepEqual(readdirSync(dir), ["config.json"]);
});

test("a crashed writer's exact lock is recovered by competing editors", async t => {
  const { dir, file, env, show } = fixture(t);
  const lock = file + ".lock";
  const crashed = spawnSync(process.execPath, ["-e",
    "require(process.argv[1]).withLock(process.argv[2], async () => process.exit(0))",
    require.resolve("../dist/lock.js"), lock], { env });
  assert.equal(crashed.status, 0);
  assert.equal(readdirSync(lock).length, 1);
  await Promise.all([["size", "72"], ["walkingSpeed", "100"]].map(edit =>
    run(process.execPath, [bin, "config", "set", ...edit], { env, timeout: 8000 })));
  assert.deepEqual(show(), { ...defaults(), size: 72, walkingSpeed: 100 });
  assert.deepEqual(readdirSync(dir), ["config.json"]);
});

test("old locks with a live owner or no owner evidence are never stolen", async t => {
  const { file, env } = fixture(t);
  const lock = file + ".lock";
  for (const owner of [true, false]) {
    mkdirSync(lock);
    if (owner) writeFileSync(join(lock, process.pid + "-" + randomUUID()), "");
    utimesSync(lock, 0, 0);
    const waiting = run(process.execPath, [bin, "config", "set", "size", "72"], { env, timeout: 8000 });
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(readdirSync(lock).length, owner ? 1 : 0);
    assert.equal(existsSync(file), owner ? false : true);
    rmSync(lock, { recursive: true });
    await waiting;
  }
});
