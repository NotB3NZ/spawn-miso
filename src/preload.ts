import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("loadSpriteMetadata", () =>
  ipcRenderer.invoke("load-sprite-metadata")
);

contextBridge.exposeInMainWorld("onOverlayCursor", (callback: (point: SpritePoint | null) => void) => {
  ipcRenderer.on("overlay-cursor", (_event, point: SpritePoint | null) => callback(point));
});

contextBridge.exposeInMainWorld("setMisoInteractive", (interactive: boolean) => {
  if (typeof interactive === "boolean") ipcRenderer.send("miso-interactive", interactive);
});
