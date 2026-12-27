import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { request, type Status } from "../control";

const { packagedExecutable } = require("../../package.json");

export type Action = "start" | "stop" | "status";
export const messages: Record<Status, string> = {
  away: "Miso is away.",
  starting: "Miso is starting.",
  roaming: "Miso is roaming.",
  stopping: "Miso is stopping.",
};

function launch() {
  const root = join(__dirname, "../..");
  const files = ["index.html", "dist/main.js", "dist/preload.js", "dist/renderer.js",
    "assets/miso-original-sprites.json", "assets/miso-original-sprites.png"];
  const missing = files.find(file => !existsSync(join(root, file)));
  if (missing) throw new Error(`Missing ${missing}. Check the project files and run npm run build.`);

  let executable: string;
  if (packagedExecutable) {
    executable = join(root, packagedExecutable);
    if (!existsSync(executable)) throw new Error("Miso Spawn is missing. Extract the complete package again.");
  } else {
    try {
      executable = require("electron");
    } catch {
      throw new Error("Electron is unavailable. Run npm ci in the Miso Spawn project.");
    }
  }
  const child = spawn(executable, packagedExecutable ? [] : [root], {
    cwd: packagedExecutable ? dirname(executable) : root,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  let failure: Error | undefined;
  child.once("error", error => { failure = error; });
  child.once("exit", (code, signal) => {
    // A concurrent start can exit cleanly after another process wins the lock.
    if (code !== 0) failure = new Error(`Electron exited (${signal ?? code}).`);
  });
  return () => {
    if (failure) throw failure;
  };
}

const runtime = {
  request,
  launch,
  wait: (signal?: AbortSignal) => delay(100, undefined, { signal }),
  now: () => performance.now(),
};
// First launch can include OS code verification and Rosetta translation.
const startupMs = packagedExecutable ? 45_000 : 12_000;
const shutdownMs = 5_000;

export async function manage(action: Action, services = runtime, signal?: AbortSignal) {
  const { request, launch, wait, now } = services;
  let state: Status;
  try {
    state = await request(action === "stop" ? "stop" : "status");
  } catch (error) {
    throw new Error(`Miso could not be reached. ${(error as Error).message} Check the desktop app and try again.`);
  }
  if (action === "status") return messages[state];
  if (action === "start" && state === "roaming") return "Miso is already roaming.";
  if (action === "stop" && state === "away") return "Miso is already away.";

  try {
    if (state === "stopping") {
      const deadline = now() + shutdownMs;
      while (state === "stopping" && now() < deadline) {
        await wait(signal);
        state = await request("confirm-stop");
      }
      if (state !== "away") throw new Error("Shutdown was not confirmed.");
      if (action === "stop") return messages.away;
    }
    if (action === "stop") throw new Error("Shutdown was not acknowledged.");

    signal?.throwIfAborted();
    const checkLaunch = state === "away" ? launch() : undefined;
    const deadline = now() + startupMs;
    while (now() < deadline) {
      await wait(signal);
      state = await request();
      if (state === "roaming") return messages.roaming;
      checkLaunch?.();
      if (state === "stopping") throw new Error("Miso is shutting down.");
    }
    throw new Error("The desktop overlay did not become ready in time.");
  } catch (error) {
    const hint = action === "start" && !packagedExecutable
      ? "Run npm run dev to see startup diagnostics." : "Check spawn-miso status and retry.";
    throw new Error(`Could not ${action} Miso. ${(error as Error).message} ${hint}`);
  }
}
