import { app, BrowserWindow, ipcMain, Menu, screen } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent, Point } from "electron";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { serve, type ApplyResult } from "./control";
import { readPreferences } from "./config";
import { defaults, numericSettings } from "./preferences";

const preview = process.argv.includes("--preview");
const debugHit = !app.isPackaged && process.argv.includes("--debug-hit");
const debugZones = !app.isPackaged && process.argv.includes("--debug-zones");
const cursorSampleMs = 33;
const capturedSampleMs = 250;

if (process.argv.includes("--quit-on-stdin-end")) {
  process.stdin.once("end", () => app.quit());
  process.stdin.resume();
}

if (!preview && process.platform === "darwin") {
  app.setActivationPolicy("accessory");
}

function overlayBounds(expanded: boolean, size: number) {
  const area = screen.getPrimaryDisplay().workArea;
  if (expanded) return area;
  const height = Math.min(Math.max(Math.ceil(size), debugHit || debugZones ? 144 : 0), area.height);
  return { x: area.x, y: area.y + area.height - height, width: area.width, height };
}

function isMisoFrame(event: IpcMainEvent | IpcMainInvokeEvent, window: BrowserWindow, page: URL) {
  return event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame?.url === page.href;
}

function configureOverlay(overlay: BrowserWindow, page: URL, size: number) {
  Menu.setApplicationMenu(null);
  overlay.once("ready-to-show", () => overlay.showInactive());
  const contents = overlay.webContents;
  let interactive = false;
  let capturing = false;
  let expanded = false;
  let cursor: Point | null = null;
  let bounds = overlay.getContentBounds();
  let timer: NodeJS.Timeout | undefined;
  let lastCapturedSample = 0;

  function setInteractive(value: boolean) {
    if (interactive === value || overlay.isDestroyed()) return;
    interactive = value;
    if (interactive) overlay.setIgnoreMouseEvents(false);
    else overlay.setIgnoreMouseEvents(true, { forward: true });
  }

  function onInteraction(event: IpcMainEvent, hit: unknown, capture: unknown, airborne: unknown, nextSize: unknown) {
    if (!timer || !isMisoFrame(event, overlay, page) ||
        typeof hit !== "boolean" || typeof capture !== "boolean" || typeof airborne !== "boolean") return;
    if (capturing !== capture) {
      capturing = capture;
      cursor = null;
      lastCapturedSample = 0;
    }
    setInteractive(hit || capturing);
    const resized = !capture && !airborne && typeof nextSize === "number" &&
      nextSize >= numericSettings.size.min && nextSize <= numericSettings.size.max && nextSize !== size;
    if (resized) size = nextSize;
    if (expanded !== airborne || resized) {
      expanded = airborne;
      // A debug strip can already be tall enough for the new sprite.
      if (!updateBounds() && resized) refreshBounds(true);
    }
  }

  // Electron reports both the cursor and content bounds in device-independent pixels.
  // Keep screen coordinates stable across strip expansion and display changes.
  function sampleCursor() {
    // During capture the DOM owns motion. A sparse independent sample can detect
    // a lost input stream even when Chromium still reports pointer capture.
    if (capturing) {
      const now = performance.now();
      if (now - lastCapturedSample < capturedSampleMs) return;
      lastCapturedSample = now;
    }
    const point = screen.getCursorScreenPoint();
    const x = point.x - bounds.x;
    const y = point.y - bounds.y;
    if (!capturing && (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height)) {
      if (cursor || interactive) {
        setInteractive(false);
        cursor = null;
        contents.send("overlay-cursor", null);
      }
    } else if (cursor?.x !== point.x || cursor.y !== point.y) {
      cursor = point;
      contents.send("overlay-cursor", cursor);
    }
  }

  function refreshBounds(force = false) {
    const next = overlay.getContentBounds();
    if (!force && bounds.x === next.x && bounds.y === next.y &&
        bounds.width === next.width && bounds.height === next.height) return;
    bounds = next;
    if (timer) {
      contents.send("overlay-bounds", bounds, size);
      sampleCursor();
    }
  }

  function stopSampling() {
    clearInterval(timer);
    timer = undefined;
    cursor = null;
    capturing = false;
    setInteractive(false);
    if (expanded && !overlay.isDestroyed()) {
      expanded = false;
      updateBounds();
    }
  }

  function startSampling() {
    if (timer || contents.getURL() !== page.href) return;
    timer = setInterval(sampleCursor, cursorSampleMs);
    refreshBounds(true);
  }

  overlay.setIgnoreMouseEvents(true, { forward: true });
  ipcMain.on("miso-interactive", onInteraction);
  overlay.on("move", () => refreshBounds());
  overlay.on("resize", () => refreshBounds());
  contents.on("did-finish-load", startSampling);
  contents.on("unresponsive", () => {
    if (!timer) return;
    stopSampling();
    // Invalidate the renderer's last hit before it resumes processing input.
    contents.send("overlay-interrupted");
  });
  contents.on("responsive", startSampling);
  contents.on("did-start-loading", stopSampling);
  contents.on("render-process-gone", stopSampling);

  function updateBounds() {
    const bounds = overlayBounds(expanded, size);
    const current = overlay.getBounds();
    if (bounds.x !== current.x || bounds.y !== current.y ||
        bounds.width !== current.width || bounds.height !== current.height) {
      overlay.setBounds(bounds);
      return true;
    }
    return false;
  }

  function updateDisplayMetrics() {
    // A scale change can leave the logical window rectangle unchanged.
    if (!updateBounds()) refreshBounds(true);
  }

  screen.on("display-metrics-changed", updateDisplayMetrics);
  screen.on("display-added", updateBounds);
  screen.on("display-removed", updateBounds);
  overlay.once("closed", () => {
    clearInterval(timer);
    ipcMain.off("miso-interactive", onInteraction);
    screen.off("display-metrics-changed", updateDisplayMetrics);
    screen.off("display-added", updateBounds);
    screen.off("display-removed", updateBounds);
  });

  let sequence = 0;
  return async () => {
    const { preferences } = await readPreferences();
    if (!timer || overlay.isDestroyed()) return "unconfirmed" as const;
    const id = ++sequence;
    return new Promise<ApplyResult>(resolve => {
      const finish = (result: ApplyResult) => {
        clearTimeout(timeout);
        ipcMain.off("miso-preferences-result", acknowledge);
        overlay.off("closed", closed);
        resolve(result);
      };
      const closed = () => finish("unconfirmed");
      const acknowledge = (event: IpcMainEvent, response: unknown, result: unknown) => {
        if (response !== id || !isMisoFrame(event, overlay, page)) return;
        if (result === "applied" || result === "deferred") finish(result);
      };
      const timeout = setTimeout(closed, 2000);
      overlay.once("closed", closed);
      ipcMain.on("miso-preferences-result", acknowledge);
      contents.send("miso-preferences", id, preferences);
    });
  };
}

let control: Awaited<ReturnType<typeof serve>> | undefined;

function startupFailed(error: unknown) {
  console.error("Could not start Miso:", error);
  control?.close();
  app.exit(1);
}

async function openWindow() {
  if (process.platform === "win32") app.setAppUserModelId(require("../package.json").appId);
  if (!preview) {
    control = await serve(() => app.quit());
    if (!control) return app.quit();
    app.once("will-quit", control.close);
  }
  const { preferences, warnings } = await readPreferences().catch(error => ({
    preferences: defaults(),
    warnings: [`Could not read Miso's preferences. Using defaults. ${error.message}`],
  }));
  for (const warning of warnings) console.warn(warning);
  const page = pathToFileURL(join(app.getAppPath(), "index.html"));
  page.searchParams.set("mode", preview ? "preview" : "overlay");
  if (debugHit) page.searchParams.set("debug-hit", "1");
  if (debugZones) page.searchParams.set("debug-zones", "1");
  const window = new BrowserWindow({
    title: "Miso Spawn",
    ...(preview ? {
      width: debugZones ? 600 : 240,
      height: debugZones ? 536 : Math.max(200, Math.ceil(preferences.size / 0.72)),
      useContentSize: true,
      resizable: true,
      backgroundColor: "#e5eeed",
    } : {
      ...overlayBounds(false, preferences.size),
      show: false,
      transparent: true,
      backgroundColor: "#00000000",
      frame: false,
      roundedCorners: false,
      alwaysOnTop: true,
      resizable: false,
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
    }),
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  ipcMain.handle("load-sprite-metadata", async event => {
    if (!isMisoFrame(event, window, page)) throw new Error("Invalid sprite metadata request");
    const assets = join(app.getAppPath(), "assets");
    const [atlas, interactions] = await Promise.all([
      readFile(join(assets, "miso-original-sprites.json"), "utf8").then(text => JSON.parse(text)),
      readFile(join(assets, "miso-interactions.json"), "utf8").then(text => JSON.parse(text)).catch(() => null),
    ]);
    return { ...atlas, interactions, preferences };
  });
  window.once("closed", () => ipcMain.removeHandler("load-sprite-metadata"));
  if (control) {
    const reload = configureOverlay(window, page, preferences.size);
    let painted = false;
    const checkReady = () => {
      if (painted && window.isVisible()) control?.ready(reload);
    };
    const onPaint = (event: IpcMainEvent, success: unknown) => {
      if (!isMisoFrame(event, window, page)) return;
      if (success === false) {
        startupFailed("The renderer could not load the sprite assets.");
      } else if (success === true) {
        painted = true;
        checkReady();
      }
    };
    ipcMain.on("miso-painted", onPaint);
    window.once("show", checkReady);
    window.once("closed", () => ipcMain.off("miso-painted", onPaint));
    window.webContents.once("render-process-gone", () => startupFailed("The renderer exited unexpectedly."));
  }
  if (debugHit) {
    window.webContents.on("console-message", ({ message }) => {
      if (message.startsWith("[Miso click]")) console.info(message);
    });
  }
  await window.loadURL(page.href);
}

// A local installer fixture must also isolate Electron's profile and instance lock.
const testHome = process.env.MISO_TEST_HOME;
if (process.env.MISO_RELEASE_DIR && testHome && isAbsolute(testHome)) {
  const profile = join(testHome, "electron");
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
}

// Acquire the lock before Electron initializes the first window. Previews stay independent.
if (preview || app.requestSingleInstanceLock()) app.whenReady().then(openWindow).catch(startupFailed);
else app.quit();
app.on("window-all-closed", () => app.quit());
