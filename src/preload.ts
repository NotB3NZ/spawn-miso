import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("loadSpriteMetadata", () =>
  ipcRenderer.invoke("load-sprite-metadata")
);

contextBridge.exposeInMainWorld("onOverlayCursor", (callback: (point: SpritePoint | null) => void,
                                                  interrupted: () => void, boundsChanged: () => void) => {
  ipcRenderer.on("overlay-cursor", (_event, point: SpritePoint | null) => callback(point));
  ipcRenderer.on("overlay-interrupted", () => interrupted());
  ipcRenderer.on("overlay-bounds", () => boundsChanged());
});

contextBridge.exposeInMainWorld("setMisoInteractive", (hit: boolean, capture: boolean, airborne: boolean) => {
  if (typeof hit === "boolean" && typeof capture === "boolean" && typeof airborne === "boolean") {
    ipcRenderer.send("miso-interactive", hit, capture, airborne);
  }
});
