import { app, BrowserWindow, ipcMain } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

app.whenReady().then(() => {
  ipcMain.handle("load-sprite-metadata", async () => {
    const path = join(app.getAppPath(), "assets", "miso-original-sprites.json");
    return JSON.parse(await readFile(path, "utf8"));
  });

  const preview = new BrowserWindow({
    title: "Miso Spawn",
    width: 240,
    height: 200,
    useContentSize: true,
    resizable: false,
    backgroundColor: "#e5eeed",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  void preview.loadFile("index.html");
});

app.on("window-all-closed", () => app.quit());
