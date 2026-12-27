const assert = require("node:assert/strict");
const { execFile, spawn, spawnSync } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { after, test } = require("node:test");
const { version } = require("../package.json");
const { parse } = require("../dist/cli/index.js");
const { manage } = require("../dist/cli/lifecycle.js");

const bin = join(__dirname, "../bin/spawn-miso.cjs");
const temp = mkdtempSync(join(tmpdir(), "ms-"));
const env = { ...process.env, MISO_CONFIG_DIR: temp };
after(() => rmSync(temp, { recursive: true, force: true }));

function cli(...args) {
  return spawnSync(process.execPath, [bin, ...args], {
    env: { ...env, TMPDIR: temp, TEMP: temp, TMP: temp }, cwd: temp, encoding: "utf8", timeout: 3000,
  });
}

test("only an interactive invocation without arguments opens the menu", () => {
  assert.equal(parse([], true), "menu");
  assert.equal(parse([], false), "--help");
  for (const command of ["start", "stop", "status", "--help", "--version"]) {
    assert.equal(parse([command], true), command);
    assert.equal(parse([command], false), command);
  }
  const usage = cli();
  assert.equal(usage.status, 0);
  assert.equal(usage.stdout, cli("--help").stdout);
  for (const command of ["start", "stop", "status", "--help", "--version"]) {
    assert.ok(usage.stdout.includes("spawn-miso " + command));
  }
  assert.equal(cli("--version").stdout.trim(), version);
});

test("unknown commands and extra arguments fail with usage guidance", () => {
  for (const args of [["restart"], ["--unknown"], ["stop", "now"]]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /spawn-miso --help/);
  }
});

test("maintenance commands are explicit and cannot remove a development checkout", () => {
  assert.equal(parse(["update"], true), "update");
  assert.equal(parse(["uninstall"], true), "uninstall");
  assert.equal(parse(["uninstall", "--yes", "--remove-preferences"], false), "uninstall");
  assert.throws(() => parse(["uninstall", "--yes", "--yes"], false), /Usage/);
  assert.throws(() => parse(["uninstall", "--force"], false), /Usage/);
  for (const args of [["update"], ["uninstall", "--yes", "--remove-preferences"]]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /installed spawn-miso/);
  }
});

test("the executable explains how to restore a missing build", () => {
  const copy = join(temp, "spawn-miso.cjs");
  copyFileSync(bin, copy);
  const result = spawnSync(process.execPath, [copy], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /npm run build/);
});

function fixture() {
  let time = 0;
  const events = [];
  const services = {
    state: "away",
    now: () => time,
    async wait() {
      time += 100;
      if (services.state === "starting") services.state = "roaming";
      if (services.state === "stopping") services.state = "away";
    },
    async request(action = "status") {
      events.push(action);
      if (action === "stop" && services.state !== "away") services.state = "stopping";
      return services.state;
    },
    launch() {
      events.push("launch");
      services.state = "starting";
      return () => {};
    },
  };
  return { services, events };
}

test("start and stop wait for confirmation and repeated actions are idempotent", async () => {
  const { services, events } = fixture();
  assert.equal(await manage("status", services), "Miso is away.");
  assert.equal(await manage("start", services), "Miso is roaming.");
  assert.equal(await manage("start", services), "Miso is already roaming.");
  assert.equal(await manage("status", services), "Miso is roaming.");
  assert.equal(await manage("stop", services), "Miso is away.");
  assert.equal(await manage("stop", services), "Miso is already away.");
  assert.equal(events.filter(event => event === "launch").length, 1);
  assert.equal(events.at(-1), "stop");
});

test("a concurrent start waits for the existing overlay without spawning again", async () => {
  const { services, events } = fixture();
  services.state = "starting";
  assert.equal(await manage("status", services), "Miso is starting.");
  assert.equal(await manage("start", services), "Miso is roaming.");
  assert.ok(!events.includes("launch"));
});

test("a failed executable or an unready renderer never reports startup success", async () => {
  const { services } = fixture();
  services.launch = () => { throw new Error("Missing dist/main.js"); };
  await assert.rejects(manage("start", services), /Missing dist\/main.js/);
  services.launch = () => () => { throw new Error("Electron exited"); };
  await assert.rejects(manage("start", services), /Electron exited/);
  services.launch = () => () => {};
  await assert.rejects(manage("start", services), /did not become ready/);
});

test("unreachable controls and incomplete shutdowns surface errors", async () => {
  const { services, events } = fixture();
  services.request = async () => { throw new Error("Control request timed out."); };
  for (const action of ["start", "stop", "status"]) {
    await assert.rejects(manage(action, services), /Miso could not be reached/);
  }
  assert.ok(!events.includes("launch"));
  const stuck = fixture().services;
  stuck.state = "roaming";
  stuck.wait = async () => {};
  let time = 0;
  stuck.now = () => time += 1000;
  await assert.rejects(manage("stop", stuck), /Shutdown was not confirmed/);
});

test("a shutdown poll can outlive its endpoint, but a silent live endpoint is an error", async t => {
  const home = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "ms-"));
  const run = join(home, "run");
  mkdirSync(run, { mode: 0o700 });
  const record = join(run, "instance");
  const id = "a".repeat(22);
  const address = process.platform === "win32" ? `\\\\.\\pipe\\miso-spawn-${id}` : join(run, id);
  let shutdownPolls = 0;
  let stopping = false;
  const server = createServer(socket => {
    socket.once("data", data => {
      if (data.toString() === "spawn-miso/1 stop\n") {
        stopping = true;
        socket.end("spawn-miso/1 stopping");
      } else {
        // Electron may close an accepted socket before will-quit removes the record.
        if (stopping && ++shutdownPolls === 2) unlinkSync(record);
        socket.end();
      }
    });
  });
  t.after(() => {
    server.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(address);
  await once(server, "listening");
  writeFileSync(record, id);
  const invoke = action => promisify(execFile)(process.execPath, [bin, action], {
    env: { ...env, MISO_CONFIG_DIR: home }, timeout: 3000,
  });
  await assert.rejects(invoke("status"), /Invalid control response/);
  assert.equal((await invoke("stop")).stdout.trim(), "Miso is away.");
  assert.equal(shutdownPolls, 2);
});

test("a fresh process detects a crashed endpoint and controls only the replacement", { timeout: 10000 }, async t => {
  const controlPath = require.resolve("../dist/control.js");
  const crashed = spawnSync(process.execPath, ["-e",
    'require(process.argv[1]).serve(() => {}).then(() => process.exit(0))', controlPath],
  { env, encoding: "utf8", timeout: 3000 });
  assert.equal(crashed.status, 0, crashed.stderr);
  assert.equal(cli("status").stdout.trim(), "Miso is away.");
  assert.equal(cli("stop").stdout.trim(), "Miso is already away.");

  const server = spawn(process.execPath, ["-e", `
    const { serve } = require(process.argv[1]);
    let control;
    const start = () => serve(() => control.close());
    Promise.all([start(), start()]).then(instances => {
      const owners = instances.filter(Boolean);
      control = owners[0];
      process.send(owners.length);
      process.once("message", () => {
        control.ready();
        process.send("ready");
        process.disconnect();
      });
    });
  `, controlPath], { env, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  t.after(() => { if (server.exitCode === null) server.kill(); });
  const exited = once(server, "exit");
  assert.equal((await once(server, "message"))[0], 1, "concurrent starts must elect a single owner");
  assert.equal(cli("status").stdout.trim(), "Miso is starting.");
  server.send("ready");
  assert.equal((await once(server, "message"))[0], "ready");
  assert.equal(cli("start").stdout.trim(), "Miso is already roaming.");
  assert.equal(cli("stop").stdout.trim(), "Miso is away.");
  assert.deepEqual(await exited, [0, null]);
  assert.equal(cli("stop").stdout.trim(), "Miso is already away.");
});

test("separate terminals serialize live reloads and report the renderer's actual result", { timeout: 10000 }, async t => {
  const controlPath = require.resolve("../dist/control.js");
  const configPath = require.resolve("../dist/config.js");
  const snapshot = join(temp, "applied.json");
  const server = spawn(process.execPath, ["-e", `
    const { serve } = require(process.argv[1]);
    const { readPreferences } = require(process.argv[2]);
    const { writeFileSync } = require("node:fs");
    let control;
    let busy = false;
    serve(() => control.close()).then(instance => {
      control = instance;
      control.ready(async () => {
        if (busy) throw new Error("Concurrent reload");
        busy = true;
        const { preferences } = await readPreferences();
        await new Promise(resolve => setTimeout(resolve, 50));
        busy = false;
        if (preferences.size === 54) throw new Error("Renderer unreachable");
        writeFileSync(process.argv[3], JSON.stringify(preferences));
        return preferences.size === 216 ? "deferred" : "applied";
      });
      process.send("ready");
      process.disconnect();
    });
  `, controlPath, configPath, snapshot], { env, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  t.after(() => { if (server.exitCode === null) server.kill(); });
  const exited = once(server, "exit");
  assert.equal((await once(server, "message"))[0], "ready");
  assert.equal(cli("status").stdout.trim(), "Miso is roaming.");
  assert.match(cli("config", "set", "size", "216").stdout, /awaiting a safe transition/);
  assert.match(cli("config", "set", "size", "54").stdout, /live application could not be confirmed/);
  assert.equal(JSON.parse(cli("config", "show").stdout).size, 54);
  assert.match(cli("config", "reset").stdout, /applied immediately/);
  const results = await Promise.all([["size", "144"], ["walkingSpeed", "80"], ["runningSpeed", "240"],
    ["interactions.licking", "false"]].map(edit => promisify(execFile)(process.execPath,
    [bin, "config", "set", ...edit], { env, cwd: temp, timeout: 5000 })));
  for (const result of results) assert.match(result.stdout, /applied immediately/);
  const latest = JSON.parse(cli("config", "show").stdout);
  assert.deepEqual(JSON.parse(readFileSync(snapshot)), latest);
  assert.equal(latest.size, 144);
  assert.equal(latest.runningSpeed, 240);
  assert.equal(latest.walkingSpeed, 80);
  assert.equal(latest.interactions.licking, false);
  assert.equal(cli("stop").stdout.trim(), "Miso is away.");
  assert.deepEqual(await exited, [0, null]);
});

test("a corrupt discovery record is replaced without signaling any process", () => {
  const controlPath = require.resolve("../dist/control.js");
  mkdirSync(join(temp, "run"), { recursive: true, mode: 0o700 });
  const record = join(temp, "run", "instance");
  writeFileSync(record, "not an endpoint");
  assert.equal(cli("status").stdout.trim(), "Miso is away.");
  const result = spawnSync(process.execPath, ["-e", `
    require(process.argv[1]).serve(() => {}).then(control => {
      if (!control) throw Error("No owner");
      control.ready();
      control.close();
    });
  `, controlPath], { env, timeout: 5000 });
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(cli("status").stdout.trim(), "Miso is away.");
});
