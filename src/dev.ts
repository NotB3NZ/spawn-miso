import { spawn } from "node:child_process";

// Launch Electron directly so its CLI cannot forward a second Ctrl+C.
const executable: string = require("electron");
const child = spawn(executable, [".", "--quit-on-stdin-end", ...process.argv.slice(2)], {
  stdio: ["pipe", "inherit", "inherit"],
  detached: process.platform !== "win32",
  windowsHide: true,
});

// Closing the pipe lets Electron quit normally on both macOS and Windows.
const quit = () => child.stdin.end();
process.on("SIGINT", quit);
process.on("SIGTERM", quit);
child.on("exit", code => {
  process.exitCode = code ?? 1;
});
