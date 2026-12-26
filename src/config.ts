import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { defaults, parseChange, validatePreferences, type Change } from "./preferences";

export function configPath() {
  const override = process.env.MISO_CONFIG_DIR;
  if (override) {
    if (!isAbsolute(override)) throw new Error("MISO_CONFIG_DIR must be an absolute path.");
    return join(override, "config.json");
  }
  const home = homedir();
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "Miso Spawn", "config.json");
  if (process.platform === "win32") {
    const roaming = process.env.APPDATA;
    const base = roaming && isAbsolute(roaming) ? roaming : join(home, "AppData", "Roaming");
    return join(base, "Miso Spawn", "config.json");
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".config"), "miso-spawn", "config.json");
}

async function read(path: string) {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    return validatePreferences(JSON.parse(text));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const result = validatePreferences({});
    result.warnings.push(`Malformed JSON in ${path}. Using defaults. The original file is preserved.`);
    return result;
  }
}

async function write(path: string, data: object) {
  const pending = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(pending, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx", flush: true });
    await rename(pending, path);
  } catch (error) {
    await unlink(pending).catch(() => {});
    throw error;
  }
}

// Hold the lock across the entire read-modify-write, including first-run initialization.
async function update(path: string, change?: Change | "reset") {
  const lock = path + ".lock";
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const deadline = performance.now() + 5000;
  for (;;) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (performance.now() >= deadline) {
        throw new Error(`Preferences are locked. Retry after other edits finish. If an editor crashed, remove ${lock}.`);
      }
      await delay(20);
    }
  }
  try {
    const current = await read(path);
    if (!change && current) return current;
    const preferences = change === "reset" ? defaults() : current?.preferences ?? defaults();
    const warnings = current?.warnings ?? [];
    if (change && change !== "reset") {
      if ("key" in change) preferences[change.key] = change.value;
      else preferences.interactions[change.interaction] = change.value;
    }
    if (warnings.length) {
      const backup = `${path}.backup-${randomUUID()}`;
      await copyFile(path, backup);
      warnings.push(`Original preferences backed up to ${backup}.`);
    }
    const data = change === "reset" ? preferences : {
      ...current?.fields,
      ...preferences,
      interactions: { ...current?.toggles, ...preferences.interactions },
    };
    await write(path, data);
    return { preferences, warnings };
  } finally {
    await rmdir(lock);
  }
}

export async function readPreferences() {
  const path = configPath();
  return await read(path) ?? update(path);
}

export async function setPreference(key: string, input: string) {
  return update(configPath(), parseChange(key, input));
}

export async function resetPreferences() {
  return update(configPath(), "reset");
}
