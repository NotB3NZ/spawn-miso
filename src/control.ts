import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { configPath } from "./config";
import { withLock } from "./lock";

export type Status = "away" | "starting" | "roaming" | "stopping";
export type ApplyResult = "applied" | "deferred" | "unconfirmed";
type Reload = () => Promise<ApplyResult>;
const windows = process.platform === "win32";
const protocol = "spawn-miso/1 ";
const timeoutMs = 1000;

function runtimeDirectory() {
  return join(dirname(configPath()), "run");
}

// Each overlay has its own endpoint. An old stop request cannot target its replacement.
function address(directory: string, id: string) {
  if (windows) return `\\\\.\\pipe\\miso-spawn-${id}`;
  const path = join(directory, id);
  // Darwin's sockaddr_un has room for 103 path bytes plus its terminator.
  // Keep discovery beside config.json even when the socket needs a shorter path.
  if (Buffer.byteLength(path) <= 103) return path;
  const short = join(homedir(), ".miso-spawn-run");
  checkDirectory(short);
  return join(short, id);
}

function checkDirectory(directory: string) {
  const info = lstatSync(directory);
  if (!info.isDirectory() || (!windows && (info.uid !== process.getuid!() || (info.mode & 0o077)))) {
    throw new Error("Miso's runtime directory must be private to the current user.");
  }
}

function session(directory: string): string | undefined {
  try {
    checkDirectory(directory);
    const record = join(directory, "instance");
    if (!lstatSync(record).isFile()) throw new Error("Invalid Miso discovery record.");
    const id = readFileSync(record, "utf8");
    return /^[a-zA-Z0-9_-]{22}$/.test(id) ? id : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function request(action: "reload"): Promise<ApplyResult | "away">;
export function request(action?: "status" | "stop" | "confirm-stop"): Promise<Status>;
export async function request(action: "status" | "stop" | "confirm-stop" | "reload" = "status"): Promise<Status | ApplyResult> {
  const directory = runtimeDirectory();
  const id = session(directory);
  if (!id) return "away";
  return new Promise((resolve, reject) => {
    const socket = createConnection(address(directory, id));
    let reply = "";
    socket.setTimeout(action === "reload" ? 4000 : timeoutMs, () => socket.destroy(new Error("Control request timed out.")));
    const command = action === "confirm-stop" ? "status" : action;
    socket.once("connect", () => socket.write(protocol + command + "\n"));
    socket.setEncoding("utf8");
    socket.on("data", data => {
      reply += data;
      if (reply.length > 64) socket.destroy(new Error("Invalid control response."));
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve("away");
      else reject(error);
    });
    socket.once("end", () => {
      // During shutdown Electron can close the socket before replying or removing
      // its discovery record. Keep polling until the endpoint is gone or time runs out.
      if (!reply && action === "confirm-stop") return resolve("stopping");
      const state = reply.slice(protocol.length);
      if (reply.startsWith(protocol)) {
        if (action === "reload" && (state === "applied" || state === "deferred" || state === "unconfirmed")) {
          return resolve(state);
        }
        if (action !== "reload" && (state === "starting" || state === "roaming" || state === "stopping")) {
          return resolve(state);
        }
      }
      reject(new Error("Invalid control response."));
    });
  });
}

export async function serve(quit: () => void) {
  const directory = runtimeDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkDirectory(directory);
  return withLock(join(directory, "startup.lock"), () => listen(directory, quit));
}

async function listen(directory: string, quit: () => void) {
  const record = join(directory, "instance");
  const previous = session(directory);
  const id = randomBytes(16).toString("base64url");
  if (!windows && Buffer.byteLength(join(directory, id)) > 103) {
    mkdirSync(join(homedir(), ".miso-spawn-run"), { mode: 0o700, recursive: true });
  }
  if (previous && await request() !== "away") return;
  if (previous && !windows) {
    const path = address(directory, previous);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
  }

  let state: Status = "starting";
  let markReady!: (reload?: Reload) => void;
  const ready = new Promise<Reload | undefined>(resolve => { markReady = resolve; });
  let queue = Promise.resolve();
  // A reload carries no settings. Read the latest atomic snapshot only when
  // the preceding renderer acknowledgement has arrived.
  function reload() {
    const task = queue.then(async () => {
      const apply = await ready;
      if (!apply || state !== "roaming") return "unconfirmed";
      return apply();
    }).catch(() => "unconfirmed");
    queue = task.then(() => {});
    return task;
  }
  const server = createServer(socket => {
    let message = "";
    socket.setTimeout(timeoutMs, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8");
    socket.on("data", data => {
      message += data;
      if (message.length > 64) return socket.destroy();
      if (!message.endsWith("\n")) return;
      message = message.slice(0, -1);
      if (message === protocol + "reload") {
        socket.setTimeout(4000);
        void reload().then(result => socket.end(protocol + result));
      } else if (message === protocol + "stop" && state !== "stopping") {
        state = "stopping";
        socket.end(protocol + state, quit);
      } else if (message === protocol + "status" || message === protocol + "stop") {
        socket.end(protocol + state);
      } else {
        socket.destroy();
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address(directory, id), resolve);
  });
  const pending = join(directory, id + ".tmp");
  try {
    writeFileSync(pending, id, { mode: 0o600, flag: "wx" });
    renameSync(pending, record);
  } catch (error) {
    server.close();
    if (lstatSync(pending, { throwIfNoEntry: false })) unlinkSync(pending);
    throw error;
  }
  return {
    ready(apply?: Reload) {
      if (state !== "starting") return;
      state = "roaming";
      markReady(apply);
    },
    close() {
      state = "stopping";
      markReady();
      server.close();
      if (session(directory) === id) unlinkSync(record);
    },
  };
}
