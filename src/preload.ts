import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("loadSpriteMetadata", () =>
  ipcRenderer.invoke("load-sprite-metadata")
);

contextBridge.exposeInMainWorld("reportMisoPaint", (success: boolean) => {
  if (typeof success === "boolean") ipcRenderer.send("miso-painted", success);
});

contextBridge.exposeInMainWorld("onOverlayCursor", (callback: (point: SpritePoint | null) => void,
                                                  interrupted: () => void, boundsChanged: (bounds: Viewport) => void) => {
  ipcRenderer.on("overlay-cursor", (_event, point: SpritePoint | null) => callback(point));
  ipcRenderer.on("overlay-interrupted", () => interrupted());
  ipcRenderer.on("overlay-bounds", (_event, bounds: Viewport) => boundsChanged(bounds));
});

contextBridge.exposeInMainWorld("setMisoInteractive", (hit: boolean, capture: boolean, airborne: boolean) => {
  if (typeof hit === "boolean" && typeof capture === "boolean" && typeof airborne === "boolean") {
    ipcRenderer.send("miso-interactive", hit, capture, airborne);
  }
});
