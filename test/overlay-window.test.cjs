const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const { defaults } = require("../dist/preferences.js");

function overlayFixture(size = defaults().size, argv = [], env = {}) {
  const screen = new EventEmitter();
  const ipcMain = new EventEmitter();
  const area = { x: -100, y: 34, width: 1280, height: 860 };
  const cursor = { x: 0, y: 810 };
  screen.getPrimaryDisplay = () => ({ workArea: { ...area } });
  screen.getCursorScreenPoint = () => ({ ...cursor });
  let userData;
  let lockDirectory;
  const app = {
    isPackaged: false,
    setPath(name, path) { if (name === "userData") userData = path; },
    requestSingleInstanceLock() { lockDirectory = userData; return true; },
    whenReady: () => new Promise(() => {}),
    on() {},
  };
  let time = 0;
  let sample;
  const context = vm.createContext({
    exports: {}, process: { argv, env, platform: "win32" }, setTimeout, clearTimeout,
    require: name => {
      if (name === "electron") return { app, screen, ipcMain, Menu: { setApplicationMenu() {} } };
      if (name === "./config") return { readPreferences: async () => ({ preferences: { ...defaults(), size: 144 } }) };
      return name.startsWith(".") ? require(join(__dirname, "../dist", name)) : require(name);
    },
    performance: { now: () => time },
    setInterval: callback => { sample = callback; return 1; },
    clearInterval: () => { sample = null; },
  });
  vm.runInContext(readFileSync(join(__dirname, "../dist/main.js"), "utf8"), context);
  const page = new URL("file:///index.html?mode=overlay");
  const messages = [];
  const changes = [];
  const ignored = [];
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url: page.href },
    getURL: () => page.href,
    send: (channel, data) => messages.push({ channel, data }),
  });
  let bounds = { ...context.overlayBounds(false, size) };
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    getBounds: () => bounds,
    getContentBounds: () => bounds,
    setBounds(next) {
      bounds = { ...next };
      changes.push(bounds);
      this.emit("move");
      this.emit("resize");
    },
    setIgnoreMouseEvents: value => ignored.push(value),
  });
  const reload = context.configureOverlay(window, page, size);
  const event = { sender: contents, senderFrame: contents.mainFrame };
  const interaction = (hit, capture, airborne, nextSize) =>
    ipcMain.emit("miso-interactive", event, hit, capture, airborne, nextSize);
  const tick = ms => {
    time += ms;
    sample?.();
  };
  return { area, cursor, screen, contents, window, ipcMain, messages, changes, ignored, interaction, tick, reload, event,
    lockDirectory };
}

test("a local installation uses its own Electron profile before acquiring the single-instance lock", t => {
  const home = mkdtempSync(join(tmpdir(), "Miso test home "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fixture = overlayFixture(defaults().size, [], { MISO_TEST_HOME: home, MISO_RELEASE_DIR: home });
  assert.equal(fixture.lockDirectory, join(home, "electron"));
  assert.equal(overlayFixture().lockDirectory, undefined);
});

test("live acknowledgements require the correct overlay frame and request ID", async () => {
  const { contents, window, ipcMain, messages, reload, event } = overlayFixture();
  contents.emit("did-finish-load");
  const result = reload();
  await new Promise(resolve => setImmediate(resolve));
  const { channel, data: id } = messages.at(-1);
  assert.equal(channel, "miso-preferences");
  ipcMain.emit("miso-preferences-result", { ...event, sender: {} }, id, "applied");
  ipcMain.emit("miso-preferences-result", event, id - 1, "applied");
  ipcMain.emit("miso-preferences-result", event, id, "deferred");
  assert.equal(await result, "deferred");
  assert.equal(ipcMain.listenerCount("miso-preferences-result"), 0);
  const interrupted = reload();
  await new Promise(resolve => setImmediate(resolve));
  window.emit("closed");
  assert.equal(await interrupted, "unconfirmed");
  assert.equal(ipcMain.listenerCount("miso-preferences-result"), 0);
});

test("a size update inside the debug strip refreshes geometry without a window resize", () => {
  const { contents, window, interaction, messages, changes } = overlayFixture(108, ["--debug-zones"]);
  contents.emit("did-finish-load");
  const before = messages.length;
  interaction(false, false, false, 54);
  assert.equal(window.getBounds().height, 144);
  assert.equal(changes.length, 0);
  assert.equal(messages.length, before + 1);
  interaction(false, false, false, 900);
  assert.equal(messages.length, before + 1);
  interaction(false, false, false, 216);
  assert.equal(window.getBounds().height, 216);
  window.emit("closed");
});

test("the strip returns to the configured height and stays inside the work area", () => {
  for (const size of [54, 216]) {
    const { area, screen, contents, window, interaction } = overlayFixture(size);
    contents.emit("did-finish-load");
    assert.equal(window.getBounds().height, size);
    assert.equal(window.getBounds().y, area.y + area.height - size);
    interaction(true, true, true);
    assert.deepEqual(window.getBounds(), area);
    interaction(false, false, false);
    assert.equal(window.getBounds().height, size);
    area.height = 40;
    screen.emit("display-metrics-changed");
    assert.deepEqual(window.getBounds(), area);
    window.emit("closed");
  }
});

test("the overlay reports each bounds change once, including scale changes with the same work area", () => {
  const { area, screen, contents, window, messages, changes, interaction } = overlayFixture();
  const count = () => messages.filter(m => m.channel === "overlay-bounds").length;
  assert.deepEqual(window.getBounds(), { x: -100, y: 786, width: 1280, height: 108 });
  contents.emit("did-finish-load");
  assert.equal(count(), 1);
  interaction(true, true, true);
  assert.deepEqual(window.getBounds(), area);
  assert.equal(count(), 2);
  window.emit("resize");
  assert.equal(count(), 2);
  Object.assign(area, { x: 20, y: 5, width: 900, height: 710 });
  screen.emit("display-metrics-changed");
  assert.deepEqual(window.getBounds(), area);
  assert.equal(count(), 3);
  screen.emit("display-metrics-changed");
  assert.equal(count(), 4);
  assert.equal(changes.length, 2);
  interaction(false, false, true);
  assert.deepEqual(window.getBounds(), area);
  interaction(false, false, false);
  assert.deepEqual(window.getBounds(), { x: 20, y: 607, width: 900, height: 108 });
  assert.equal(count(), 5);
  window.emit("closed");
});

test("captured movement is sampled sparsely and a stalled renderer restores click-through and strip bounds", () => {
  const { cursor, contents, window, ipcMain, screen, messages, ignored, interaction, tick } = overlayFixture();
  contents.emit("did-finish-load");
  interaction(true, true, true);
  const count = () => messages.filter(m => m.channel === "overlay-cursor").length;
  const initial = count();
  for (let i = 0; i < 7; i++) {
    cursor.x++;
    tick(33);
  }
  assert.equal(count(), initial);
  tick(33);
  assert.equal(count(), initial + 1);
  tick(300);
  assert.equal(count(), initial + 1);
  assert.equal(ignored.at(-1), false);
  contents.emit("unresponsive");
  assert.equal(ignored.at(-1), true);
  assert.equal(window.getBounds().height, 108);
  assert.equal(messages.at(-1).channel, "overlay-interrupted");
  interaction(true, true, true);
  assert.equal(ignored.at(-1), true);
  contents.emit("responsive");
  assert.equal(messages.at(-1).channel, "overlay-cursor");
  interaction(true, false, false);
  assert.equal(ignored.at(-1), false);
  contents.emit("render-process-gone");
  assert.equal(ignored.at(-1), true);
  window.emit("closed");
  assert.equal(ipcMain.listenerCount("miso-interactive"), 0);
  assert.equal(screen.listenerCount("display-metrics-changed"), 0);
  const total = messages.length;
  tick(1000);
  assert.equal(messages.length, total);
});
