import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("loadSpriteMetadata", () =>
  ipcRenderer.invoke("load-sprite-metadata")
);
