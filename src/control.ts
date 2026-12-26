import { randomBytes } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Status = "away" | "starting" | "roaming" | "stopping";
const windows = process.platform === "win32";
const directory = join(tmpdir(), windows ? "miso-spawn" : `miso-spawn-${process.getuid!()}`);
const record = join(directory, "instance");
const protocol = "spawn-miso/1 ";
const timeoutMs = 1000;

// Each overlay has its own endpoint. An old stop request cannot target its replacement.
function address(id: string) {
  return windows ? `\\\\.\\pipe\\miso-spawn-${id}` : join(directory, id);
}

function session(): string | undefined {
  try {
    const id = readFileSync(record, "utf8");
    return /^[a-zA-Z0-9_-]{22}$/.test(id) ? id : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function request(action: "status" | "stop" = "status"): Promise<Status> {
  const id = session();
  if (!id) return "away";
  return new Promise((resolve, reject) => {
    const socket = createConnection(address(id));
    let reply = "";
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error("Control request timed out.")));
    socket.once("connect", () => socket.write(protocol + action + "\n"));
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
      const state = reply.slice(protocol.length);
      if (reply.startsWith(protocol) && (state === "starting" || state === "roaming" || state === "stopping")) {
        resolve(state);
      } else {
        reject(new Error("Invalid control response."));
      }
    });
  });
}

// Publish the complete record without replacing a concurrent launch's endpoint.
function publish(id: string) {
  const pending = join(directory, id + ".tmp");
  writeFileSync(pending, id, { mode: 0o600, flag: "wx" });
  try {
    linkSync(pending, record);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    unlinkSync(pending);
  }
}

export async function serve(quit: () => void) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const info = lstatSync(directory);
  if (!info.isDirectory() || (!windows && (info.uid !== process.getuid!() || (info.mode & 0o077)))) {
    throw new Error("Miso's runtime directory must be private to the current user.");
  }
  const previous = session();
  if (previous && await request() !== "away") return;
  if (lstatSync(record, { throwIfNoEntry: false })) {
    if (session() !== previous) return;
    unlinkSync(record);
    if (previous && !windows) {
      const path = address(previous);
      if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
    }
  }

  const id = randomBytes(16).toString("base64url");
  let state: Status = "starting";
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
      if (message !== protocol + "status" && message !== protocol + "stop") {
        socket.destroy();
      } else if (message === protocol + "stop" && state !== "stopping") {
        state = "stopping";
        socket.end(protocol + state, quit);
      } else {
        socket.end(protocol + state);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address(id), resolve);
  });
  try {
    if (!publish(id)) {
      server.close();
      return;
    }
  } catch (error) {
    server.close();
    throw error;
  }
  return {
    ready() {
      if (state === "starting") state = "roaming";
    },
    close() {
      server.close();
      if (session() === id) unlinkSync(record);
    },
  };
}
