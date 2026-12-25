import { app, BrowserWindow, ipcMain, Menu, screen } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const preview = process.argv.includes("--preview");

if (process.argv.includes("--quit-on-stdin-end")) {
  process.stdin.once("end", () => app.quit());
  process.stdin.resume();
}

if (!preview && process.platform === "darwin") {
  app.setActivationPolicy("accessory");
}

function overlayBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  const height = Math.min(108, area.height);
  return { x: area.x, y: area.y + area.height - height, width: area.width, height };
}

function configureOverlay(overlay: BrowserWindow) {
  Menu.setApplicationMenu(null);
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.once("ready-to-show", () => overlay.showInactive());

  function updateBounds() {
    const bounds = overlayBounds();
    const current = overlay.getBounds();
    if (bounds.x !== current.x || bounds.y !== current.y ||
        bounds.width !== current.width || bounds.height !== current.height) {
      overlay.setBounds(bounds);
    }
  }

  screen.on("display-metrics-changed", updateBounds);
  screen.on("display-added", updateBounds);
  screen.on("display-removed", updateBounds);
  overlay.once("closed", () => {
    screen.off("display-metrics-changed", updateBounds);
    screen.off("display-added", updateBounds);
    screen.off("display-removed", updateBounds);
  });
}

app.whenReady().then(() => {
  ipcMain.handle("load-sprite-metadata", async () => {
    const path = join(app.getAppPath(), "assets", "miso-original-sprites.json");
    return JSON.parse(await readFile(path, "utf8"));
  });

  const window = new BrowserWindow({
    title: "Miso Spawn",
    ...(preview ? {
      width: 240,
      height: 200,
      useContentSize: true,
      resizable: true,
      backgroundColor: "#e5eeed",
    } : {
      ...overlayBounds(),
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
  if (!preview) configureOverlay(window);
  void window.loadFile("index.html", { query: { mode: preview ? "preview" : "overlay" } });
});

app.on("window-all-closed", () => app.quit());
