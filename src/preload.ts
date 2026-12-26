import { contextBridge, ipcRenderer } from "electron";
import type { Preferences } from "./preferences";

contextBridge.exposeInMainWorld("loadSpriteMetadata", () =>
  ipcRenderer.invoke("load-sprite-metadata")
);

contextBridge.exposeInMainWorld("reportMisoPaint", (success: boolean) => {
  if (typeof success === "boolean") ipcRenderer.send("miso-painted", success);
});

contextBridge.exposeInMainWorld("onMisoPreferences", (apply: (preferences: Preferences) => Promise<string>) => {
  ipcRenderer.on("miso-preferences", async (_event, id: number, preferences: Preferences) => {
    const result = await apply(preferences);
    ipcRenderer.send("miso-preferences-result", id, result);
  });
});

contextBridge.exposeInMainWorld("onOverlayCursor", (callback: (point: SpritePoint | null) => void,
                                                  interrupted: () => void, boundsChanged: (bounds: Viewport, size: number) => void) => {
  ipcRenderer.on("overlay-cursor", (_event, point: SpritePoint | null) => callback(point));
  ipcRenderer.on("overlay-interrupted", () => interrupted());
  ipcRenderer.on("overlay-bounds", (_event, bounds: Viewport, size: number) => boundsChanged(bounds, size));
});

contextBridge.exposeInMainWorld("setMisoInteractive", (hit: boolean, capture: boolean, airborne: boolean, size: number) => {
  if (typeof hit === "boolean" && typeof capture === "boolean" && typeof airborne === "boolean") {
    ipcRenderer.send("miso-interactive", hit, capture, airborne, size);
  }
});
