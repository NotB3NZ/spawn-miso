const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

function overlayFixture() {
  const screen = new EventEmitter();
  const ipcMain = new EventEmitter();
  const area = { x: -100, y: 34, width: 1280, height: 860 };
  const cursor = { x: 0, y: 810 };
  screen.getPrimaryDisplay = () => ({ workArea: { ...area } });
  screen.getCursorScreenPoint = () => ({ ...cursor });
  const app = { isPackaged: false, requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}), on() {} };
  let time = 0;
  let sample;
  const context = vm.createContext({
    exports: {}, process: { argv: [], platform: "win32" },
    require: name => {
      if (name === "electron") return { app, screen, ipcMain, Menu: { setApplicationMenu() {} } };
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
  let bounds = { ...context.overlayBounds() };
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
  context.configureOverlay(window, page);
  const interaction = (hit, capture, airborne) =>
    ipcMain.emit("miso-interactive", { sender: contents, senderFrame: contents.mainFrame }, hit, capture, airborne);
  const tick = ms => {
    time += ms;
    sample?.();
  };
  return { area, cursor, screen, contents, window, ipcMain, messages, changes, ignored, interaction, tick };
}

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
